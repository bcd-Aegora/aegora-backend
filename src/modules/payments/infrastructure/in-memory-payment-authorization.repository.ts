import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AppError } from '../../../app/errors/app-error';
import { ErrorCodes } from '../../../app/errors/error-codes';
import type { PaymentAuthorizationRecord } from '../domain/payment-authorization';
import { PaymentAuthorizationStatuses } from '../domain/payment-authorization-status';
import type {
  AuthorizePaymentInput,
  BoundPaymentFields,
  PaymentAuthorizationPort,
} from '../ports/payment-authorization.port';

@Injectable()
export class InMemoryPaymentAuthorizationRepository
  implements PaymentAuthorizationPort
{
  private readonly byId = new Map<string, PaymentAuthorizationRecord>();
  private readonly byPaymentRequestId = new Map<string, string>();

  clear(): void {
    this.byId.clear();
    this.byPaymentRequestId.clear();
  }

  async authorize(
    input: AuthorizePaymentInput,
  ): Promise<PaymentAuthorizationRecord> {
    const existingId = this.byPaymentRequestId.get(input.paymentRequestId);
    if (existingId) {
      const existing = this.byId.get(existingId)!;
      assertSameBinding(existing, input);
      return existing;
    }

    const record: PaymentAuthorizationRecord = {
      id: randomUUID(),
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
      createdAt: new Date(),
      consumedAt: null,
    };
    this.byId.set(record.id, record);
    this.byPaymentRequestId.set(record.paymentRequestId, record.id);
    return record;
  }

  async assertReadyForSettlement(
    authorizationId: string,
    expected: BoundPaymentFields,
    now: Date,
  ): Promise<PaymentAuthorizationRecord> {
    const row = this.byId.get(authorizationId);
    if (!row) {
      throw new AppError(
        ErrorCodes.PAYMENT_AUTHORIZATION_NOT_FOUND,
        'Payment authorization not found',
        404,
      );
    }
    assertReady(row, expected, now);
    return row;
  }

  async consume(
    authorizationId: string,
    consumedAt: Date,
  ): Promise<PaymentAuthorizationRecord | null> {
    const row = this.byId.get(authorizationId);
    if (!row) {
      return null;
    }
    if (row.status === PaymentAuthorizationStatuses.CONSUMED) {
      return row;
    }
    row.status = PaymentAuthorizationStatuses.CONSUMED;
    row.consumedAt = consumedAt;
    return row;
  }

  async findByPaymentRequestId(
    paymentRequestId: string,
  ): Promise<PaymentAuthorizationRecord | null> {
    const id = this.byPaymentRequestId.get(paymentRequestId);
    return id ? (this.byId.get(id) ?? null) : null;
  }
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
