import type { Decision } from '../../policies/domain/decision';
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

export type ReceiptRepository = {
  create(input: CreateReceiptInput): Promise<ReceiptRecord>;
  findById(id: string): Promise<ReceiptRecord | null>;
  findByPaymentRequestId(
    paymentRequestId: string,
  ): Promise<ReceiptRecord | null>;
  findByTransactionId(transactionId: string): Promise<ReceiptRecord | null>;
};
