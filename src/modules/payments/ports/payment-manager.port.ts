export const PAYMENT_MANAGER_PORT = Symbol('PAYMENT_MANAGER_PORT');

/**
 * On-chain AegoraPaymentManager boundary (ADR-0010).
 * Implementations may be in-process (local sim) or RPC-backed; both must
 * enforce exact-field authorize/consume and fail closed on mismatch/replay.
 */
export type PaymentManagerAuthorizeInput = {
  /** Payment request id: one authorization each (Solidity `paymentId`). */
  paymentId: string;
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
  approvalRef: string | null;
  expiresAt: Date;
  /** Evaluation clock (tests inject a fixed instant). */
  now?: Date;
  /** Workspace scope. Required by `rpc-v2`; the V1 adapters ignore it. */
  workspaceId?: string;
  /** Preflight request fingerprint (hex sha256). Bound into the approver EIP-712 digest by `rpc-v2`. */
  requestFingerprint?: string | null;
  /**
   * True for any decision other than ALLOW. `rpc-v2` treats an omitted value as true, so an
   * unknown decision fails closed.
   */
  requiresApproval?: boolean;
  /** Workspace approver signatures for `rpc-v2`. Empty until the approvals flow can collect them. */
  approvals?: PaymentApprovalSignatureInput[];
};

/** A workspace approver's EIP-712 `PaymentApproval` signature (EOA or ERC-1271). */
export type PaymentApprovalSignatureInput = {
  approver: string;
  signature: string;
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
