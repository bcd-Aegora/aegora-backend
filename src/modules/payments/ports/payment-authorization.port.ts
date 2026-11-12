import type { PaymentAuthorizationRecord } from '../domain/payment-authorization';

export const PAYMENT_AUTHORIZATION_PORT = Symbol('PAYMENT_AUTHORIZATION_PORT');

export type AuthorizePaymentInput = {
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
  expiresAt: Date;
};

/** Exact bound fields the adapter must settle against. */
export type BoundPaymentFields = {
  paymentRequestId: string;
  workspaceId: string;
  agentId: string;
  amountBaseUnits: string;
  asset: string;
  network: string;
  providerId: string;
};

export type PaymentAuthorizationPort = {
  authorize(input: AuthorizePaymentInput): Promise<PaymentAuthorizationRecord>;
  /**
   * Fail closed unless status is AUTHORIZED, unexpired, and fields match exactly.
   * Does not consume — call `consume` after the adapter returns a terminal outcome.
   */
  assertReadyForSettlement(
    authorizationId: string,
    expected: BoundPaymentFields,
    now: Date,
  ): Promise<PaymentAuthorizationRecord>;
  consume(
    authorizationId: string,
    consumedAt: Date,
  ): Promise<PaymentAuthorizationRecord | null>;
  findByPaymentRequestId(
    paymentRequestId: string,
  ): Promise<PaymentAuthorizationRecord | null>;
};
