import type { Decision } from '../../policies/domain/decision';

export type ReceiptRecord = {
  id: string;
  workspaceId: string;
  agentId: string;
  paymentRequestId: string;
  transactionId: string;
  receiptHash: string;
  requestFingerprint: string;
  policyVersion: number;
  policyHash: string;
  decision: Decision;
  reasonCodes: readonly string[];
  approvalId: string | null;
  settlementReference: string | null;
  amountBaseUnits: string;
  asset: string;
  network: string;
  providerId: string;
  correlationId: string | null;
  createdAt: Date;
};
