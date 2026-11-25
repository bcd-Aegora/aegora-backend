import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { AppError } from '../../../app/errors/app-error';
import { ErrorCodes } from '../../../app/errors/error-codes';
import type {
  PaymentManagerAuthorizeInput,
  PaymentManagerBoundFields,
  PaymentManagerPort,
} from '../ports/payment-manager.port';

type StoredAuth = {
  agentId: string;
  payTo: string;
  assetAddress: string;
  amountBaseUnits: string;
  policyHash: string;
  policyVersion: number;
  approvalRef: string | null;
  expiresAt: Date;
  status: 'AUTHORIZED' | 'CONSUMED' | 'REVOKED';
};

/**
 * Local simulation of AegoraPaymentManager rules (no RPC).
 * Used when `BLOCKCHAIN_RPC_URL` is unset so settle still exercises the
 * authorize → exact-match consume gate. Not an on-chain claim.
 */
@Injectable()
export class InProcessPaymentManagerAdapter implements PaymentManagerPort {
  private readonly byPaymentId = new Map<string, StoredAuth>();

  clear(): void {
    this.byPaymentId.clear();
  }

  mode(): string {
    return 'inprocess';
  }

  async authorize(input: PaymentManagerAuthorizeInput): Promise<void> {
    if (!input.paymentId || !input.agentId) {
      throw new AppError(
        ErrorCodes.PAYMENT_MANAGER_DENIED,
        'PaymentManager authorize requires paymentId and agentId',
        409,
      );
    }
    if (!isAddress(input.payTo) || !isAddress(input.assetAddress)) {
      throw new AppError(
        ErrorCodes.PAYMENT_MANAGER_DENIED,
        'PaymentManager authorize requires payTo and asset addresses',
        409,
      );
    }
    if (!isPositiveBaseUnits(input.amountBaseUnits)) {
      throw new AppError(
        ErrorCodes.PAYMENT_MANAGER_DENIED,
        'PaymentManager authorize requires positive amount',
        409,
      );
    }
    if (!input.policyHash || input.policyVersion <= 0) {
      throw new AppError(
        ErrorCodes.PAYMENT_MANAGER_DENIED,
        'PaymentManager authorize requires policy hash/version',
        409,
      );
    }
    const now = input.now ?? new Date();
    if (input.expiresAt.getTime() <= now.getTime()) {
      throw new AppError(
        ErrorCodes.PAYMENT_MANAGER_DENIED,
        'PaymentManager authorize expiresAt is already past',
        409,
      );
    }

    const existing = this.byPaymentId.get(input.paymentId);
    if (existing) {
      throw new AppError(
        ErrorCodes.PAYMENT_MANAGER_REPLAY,
        'PaymentManager paymentId already used',
        409,
      );
    }

    this.byPaymentId.set(input.paymentId, {
      agentId: input.agentId,
      payTo: normalizeAddress(input.payTo),
      assetAddress: normalizeAddress(input.assetAddress),
      amountBaseUnits: input.amountBaseUnits,
      policyHash: input.policyHash,
      policyVersion: input.policyVersion,
      approvalRef: input.approvalRef,
      expiresAt: input.expiresAt,
      status: 'AUTHORIZED',
    });
  }

  async isReady(
    fields: PaymentManagerBoundFields,
    now: Date,
  ): Promise<boolean> {
    const row = this.byPaymentId.get(fields.paymentId);
    if (!row || row.status !== 'AUTHORIZED') {
      return false;
    }
    if (row.expiresAt.getTime() < now.getTime()) {
      return false;
    }
    return fieldsMatch(row, fields);
  }

  async consume(fields: PaymentManagerBoundFields, now: Date): Promise<void> {
    const row = this.byPaymentId.get(fields.paymentId);
    if (!row || row.status !== 'AUTHORIZED') {
      throw new AppError(
        ErrorCodes.PAYMENT_MANAGER_DENIED,
        'PaymentManager authorization not ready',
        409,
      );
    }
    if (row.expiresAt.getTime() < now.getTime()) {
      throw new AppError(
        ErrorCodes.PAYMENT_MANAGER_EXPIRED,
        'PaymentManager authorization expired',
        409,
      );
    }
    if (!fieldsMatch(row, fields)) {
      throw new AppError(
        ErrorCodes.PAYMENT_MANAGER_MISMATCH,
        'PaymentManager bound fields mismatch',
        409,
      );
    }
    row.status = 'CONSUMED';
  }
}

/** Deterministic 20-byte hex address from an opaque id (in-process / demo only). */
export function syntheticAddressFromId(id: string): string {
  const digest = createHash('sha256').update(id).digest('hex');
  return `0x${digest.slice(0, 40)}`;
}

function fieldsMatch(
  row: StoredAuth,
  fields: PaymentManagerBoundFields,
): boolean {
  return (
    row.agentId === fields.agentId &&
    row.payTo === normalizeAddress(fields.payTo) &&
    row.assetAddress === normalizeAddress(fields.assetAddress) &&
    row.amountBaseUnits === fields.amountBaseUnits
  );
}

function isAddress(value: string): boolean {
  return /^0x[a-fA-F0-9]{40}$/.test(value);
}

function normalizeAddress(value: string): string {
  return value.toLowerCase();
}

function isPositiveBaseUnits(value: string): boolean {
  if (!/^[0-9]+$/.test(value)) {
    return false;
  }
  try {
    return BigInt(value) > 0n;
  } catch {
    return false;
  }
}
