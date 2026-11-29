import type { PaymentAuthorizationStatus } from './payment-authorization-status';

/** Bound settlement authorization (ADR-0010 off-chain gate; on-chain PaymentManager later). */
export type PaymentAuthorizationRecord = {
  id: string;
  paymentRequestId: string;
  workspaceId: string;
  agentId: string;
  amountBaseUnits: string;
  asset: string;
  network: string;
  /** Recipient / paid-resource binding (provider id until catalog exposes payTo). */
  providerId: string;
  policyVersion: number;
  policyHash: string;
  approvalId: string | null;
  nonce: string;
  status: PaymentAuthorizationStatus;
  expiresAt: Date;
  createdAt: Date;
  consumedAt: Date | null;
};
