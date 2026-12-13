import type { Decision } from '../../policies/domain/decision';
import type { ReceiptAnchorStatus } from '../domain/receipt-anchor-status';
import type { ReceiptRecord } from '../domain/receipt';

export const RECEIPT_REPOSITORY = Symbol('RECEIPT_REPOSITORY');

export type CreateReceiptInput = {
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
};

export type UpdateReceiptAnchorInput = {
  id: string;
  anchorStatus: ReceiptAnchorStatus;
  anchorReference: string | null;
  anchorDetail: string | null;
  anchoredAt: Date | null;
};

export type UpdateReceiptBatchInput = {
  ids: readonly string[];
  anchorStatus: ReceiptAnchorStatus;
  anchorReference: string | null;
  anchorDetail: string | null;
  anchoredAt: Date | null;
};

export type ReceiptRepository = {
  /** One write for a whole batch. Receipts that are already ANCHORED are left alone. */
  updateBatchAnchor(input: UpdateReceiptBatchInput): Promise<number>;
  create(input: CreateReceiptInput): Promise<ReceiptRecord>;
  updateAnchor(input: UpdateReceiptAnchorInput): Promise<ReceiptRecord | null>;
  findById(id: string): Promise<ReceiptRecord | null>;
  findByPaymentRequestId(
    paymentRequestId: string,
  ): Promise<ReceiptRecord | null>;
  findByTransactionId(transactionId: string): Promise<ReceiptRecord | null>;
  listByWorkspace(workspaceId: string): Promise<ReceiptRecord[]>;
};
