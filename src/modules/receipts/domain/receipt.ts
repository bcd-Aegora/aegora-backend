import type { Decision } from '../../policies/domain/decision';
import type { ReceiptAnchorStatus } from './receipt-anchor-status';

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
  anchorStatus: ReceiptAnchorStatus;
  anchorReference: string | null;
  anchorDetail: string | null;
  anchoredAt: Date | null;
  createdAt: Date;
};
