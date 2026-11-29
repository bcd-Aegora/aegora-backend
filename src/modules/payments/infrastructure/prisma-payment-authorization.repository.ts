import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AppError } from '../../../app/errors/app-error';
import { ErrorCodes } from '../../../app/errors/error-codes';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import type { PaymentAuthorizationRecord } from '../domain/payment-authorization';
import {
  PaymentAuthorizationStatuses,
  type PaymentAuthorizationStatus,
} from '../domain/payment-authorization-status';
import type {
  AuthorizePaymentInput,
  BoundPaymentFields,
  PaymentAuthorizationPort,
} from '../ports/payment-authorization.port';

@Injectable()
export class PrismaPaymentAuthorizationRepository
  implements PaymentAuthorizationPort
{
  constructor(private readonly prisma: PrismaService) {}

  async authorize(
    input: AuthorizePaymentInput,
  ): Promise<PaymentAuthorizationRecord> {
    const existing = await this.prisma.paymentAuthorization.findUnique({
      where: { paymentRequestId: input.paymentRequestId },
    });
    if (existing) {
      const record = toRecord(existing);
      assertSameBinding(record, input);
      return record;
    }

    try {
      const row = await this.prisma.paymentAuthorization.create({
        data: {
          paymentRequestId: input.paymentRequestId,
          workspaceId: input.workspaceId,
          agentId: input.agentId,
          amountBaseUnits: input.amountBaseUnits,
          asset: input.asset,
          network: input.network,
          providerId: input.providerId,
          policyVersion: input.policyVersion,
          policyHash: input.policyHash,
          approvalId: input.approvalId,
          nonce: randomUUID(),
          status: PaymentAuthorizationStatuses.AUTHORIZED,
          expiresAt: input.expiresAt,
        },
      });
      return toRecord(row);
    } catch {
      const raced = await this.prisma.paymentAuthorization.findUnique({
        where: { paymentRequestId: input.paymentRequestId },
      });
      if (raced) {
        const record = toRecord(raced);
        assertSameBinding(record, input);
        return record;
      }
      throw new Error('Failed to create payment authorization');
    }
  }

  async assertReadyForSettlement(
    authorizationId: string,
    expected: BoundPaymentFields,
    now: Date,
  ): Promise<PaymentAuthorizationRecord> {
    const row = await this.prisma.paymentAuthorization.findUnique({
      where: { id: authorizationId },
    });
    if (!row) {
      throw new AppError(
        ErrorCodes.PAYMENT_AUTHORIZATION_NOT_FOUND,
        'Payment authorization not found',
        404,
      );
    }
    const record = toRecord(row);
    assertReady(record, expected, now);
    return record;
  }

  async consume(
    authorizationId: string,
    consumedAt: Date,
  ): Promise<PaymentAuthorizationRecord | null> {
    const existing = await this.prisma.paymentAuthorization.findUnique({
      where: { id: authorizationId },
    });
    if (!existing) {
      return null;
    }
    if (existing.status === PaymentAuthorizationStatuses.CONSUMED) {
      return toRecord(existing);
    }
    const row = await this.prisma.paymentAuthorization.update({
      where: { id: authorizationId },
      data: {
        status: PaymentAuthorizationStatuses.CONSUMED,
        consumedAt,
      },
    });
    return toRecord(row);
  }

  async findByPaymentRequestId(
    paymentRequestId: string,
  ): Promise<PaymentAuthorizationRecord | null> {
    const row = await this.prisma.paymentAuthorization.findUnique({
      where: { paymentRequestId },
    });
    return row ? toRecord(row) : null;
  }
}

type PrismaAuthRow = {
  id: string;
  paymentRequestId: string;
  workspaceId: string;
  agentId: string;
  amountBaseUnits: string;
  asset: string;
  network: string;
  providerId: string;
  policyVersion: number;
  policyHash: string;
  approvalId: string | null;
  nonce: string;
  status: string;
  expiresAt: Date;
  createdAt: Date;
  consumedAt: Date | null;
};

function toRecord(row: PrismaAuthRow): PaymentAuthorizationRecord {
  return {
    id: row.id,
    paymentRequestId: row.paymentRequestId,
    workspaceId: row.workspaceId,
    agentId: row.agentId,
    amountBaseUnits: row.amountBaseUnits,
    asset: row.asset,
    network: row.network,
    providerId: row.providerId,
    policyVersion: row.policyVersion,
    policyHash: row.policyHash,
    approvalId: row.approvalId,
    nonce: row.nonce,
    status: row.status as PaymentAuthorizationStatus,
    expiresAt: row.expiresAt,
    createdAt: row.createdAt,
    consumedAt: row.consumedAt,
  };
}

function assertSameBinding(
  existing: PaymentAuthorizationRecord,
  input: AuthorizePaymentInput,
): void {
  if (
    existing.workspaceId !== input.workspaceId ||
    existing.agentId !== input.agentId ||
    existing.amountBaseUnits !== input.amountBaseUnits ||
    existing.asset !== input.asset ||
    existing.network !== input.network ||
    existing.providerId !== input.providerId ||
    existing.policyVersion !== input.policyVersion ||
    existing.policyHash !== input.policyHash ||
    existing.approvalId !== input.approvalId
  ) {
    throw new AppError(
      ErrorCodes.PAYMENT_AUTHORIZATION_MISMATCH,
      'Existing payment authorization does not match settlement fields',
      409,
    );
  }
}

function assertReady(
  row: PaymentAuthorizationRecord,
  expected: BoundPaymentFields,
  now: Date,
): void {
  if (row.status === PaymentAuthorizationStatuses.CONSUMED) {
    throw new AppError(
      ErrorCodes.PAYMENT_AUTHORIZATION_CONSUMED,
      'Payment authorization already consumed',
      409,
    );
  }
  if (
    row.status === PaymentAuthorizationStatuses.REVOKED ||
    row.status === PaymentAuthorizationStatuses.EXPIRED
  ) {
    throw new AppError(
      ErrorCodes.PAYMENT_AUTHORIZATION_DENIED,
      `Payment authorization is ${row.status}`,
      409,
    );
  }
  if (row.status !== PaymentAuthorizationStatuses.AUTHORIZED) {
    throw new AppError(
      ErrorCodes.PAYMENT_AUTHORIZATION_DENIED,
      `Payment authorization is ${row.status}`,
      409,
    );
  }
  if (row.expiresAt.getTime() <= now.getTime()) {
    throw new AppError(
      ErrorCodes.PAYMENT_AUTHORIZATION_EXPIRED,
      'Payment authorization has expired',
      409,
    );
  }
  if (
    row.paymentRequestId !== expected.paymentRequestId ||
    row.workspaceId !== expected.workspaceId ||
    row.agentId !== expected.agentId ||
    row.amountBaseUnits !== expected.amountBaseUnits ||
    row.asset !== expected.asset ||
    row.network !== expected.network ||
    row.providerId !== expected.providerId
  ) {
    throw new AppError(
      ErrorCodes.PAYMENT_AUTHORIZATION_MISMATCH,
      'Payment authorization fields do not match settlement attempt',
      409,
    );
  }
}
