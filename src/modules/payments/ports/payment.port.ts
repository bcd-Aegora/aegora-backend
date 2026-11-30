export const PAYMENT_PORT = Symbol('PAYMENT_PORT');

export type PaymentExecuteInput = {
  authorizationId: string;
  paymentRequestId: string;
  workspaceId: string;
  agentId: string;
  amountBaseUnits: string;
  asset: string;
  network: string;
  providerId: string;
  category: string | null;
  /** Resolved on-chain recipient (catalog / map). Required for x402. */
  payTo?: string;
  /** Resolved ERC-20 (or asset) contract address. Required for x402. */
  assetAddress?: string;
  now?: Date;
};

/** `UNKNOWN`: money may have moved; never treat it as a failure. */
export type PaymentExecuteOutcome = 'SETTLED' | 'FAILED' | 'UNKNOWN';

export type PaymentExecuteResult = {
  outcome: PaymentExecuteOutcome;
  /** Adapter-specific reference (stub uses `stub:<uuid>`). Never a signing key. */
  settlementReference: string | null;
  failureDetail: string | null;
};

export type PaymentOutcomeQuery = {
  paymentRequestId: string;
  agentId: string;
  amountBaseUnits: string;
};

export type PaymentPort = {
  execute(input: PaymentExecuteInput): Promise<PaymentExecuteResult>;
  /**
   * What the system of record shows for an earlier attempt, without paying.
   * `UNKNOWN` while it can still go either way. Absent when the adapter keeps
   * no record to ask.
   */
  findOutcome?(query: PaymentOutcomeQuery): Promise<PaymentExecuteResult>;
};
