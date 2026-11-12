import type { Decision } from '../../policies/domain/decision';

export const SETTLEMENT_CONTEXT_PORT = Symbol('SETTLEMENT_CONTEXT_PORT');

/** Preflight + payment request fields needed to gate and execute settlement. */
export type SettlementContext = {
  paymentRequestId: string;
  workspaceId: string;
  agentId: string;
  amountBaseUnits: string;
  asset: string;
  network: string;
  providerId: string;
  category: string | null;
  requestFingerprint: string;
  decision: Decision;
  reasonCodes: readonly string[];
  policyVersion: number;
  policyHash: string;
  approvalId: string | null;
  correlationId: string | null;
};

export type SettlementContextPort = {
  findByPaymentRequestId(
    paymentRequestId: string,
  ): Promise<SettlementContext | null>;
};
