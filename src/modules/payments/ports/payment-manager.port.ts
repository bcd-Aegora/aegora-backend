export const PAYMENT_MANAGER_PORT = Symbol('PAYMENT_MANAGER_PORT');

/**
 * On-chain AegoraPaymentManager boundary (ADR-0010).
 * Implementations may be in-process (local sim) or RPC-backed; both must
 * enforce exact-field authorize/consume and fail closed on mismatch/replay.
 */
export type PaymentManagerAuthorizeInput = {
  /** Payment request id: one authorization each (Solidity `paymentId`). */
  paymentId: string;
  workspaceId: string;
  agentId: string;
  /** Registry provider whose registered address must equal `payTo`. */
  providerId: string;
  /** CAIP-2 network of the payment request. */
  network: string;
  payTo: string;
  assetAddress: string;
  amountBaseUnits: string;
  policyHash: string;
  policyVersion: number;
  requestFingerprint: string;
  approvalRef: string | null;
  expiresAt: Date;
  requiresApproval: boolean;
  approvers: string[];
  approverSignatures: string[];
  /** Evaluation clock (tests inject a fixed instant). */
  now?: Date;
};

export type PaymentManagerBoundFields = {
  paymentId: string;
  agentId: string;
  payTo: string;
  assetAddress: string;
  amountBaseUnits: string;
};

export type PaymentManagerPort = {
  /** Human-readable mode for logs/tests: `inprocess` | `rpc` | `disabled`. */
  mode(): string;
  authorize(input: PaymentManagerAuthorizeInput): Promise<void>;
  isReady(fields: PaymentManagerBoundFields, now: Date): Promise<boolean>;
  consume(fields: PaymentManagerBoundFields, now: Date): Promise<void>;
};
