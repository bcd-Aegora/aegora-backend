import type { TransactionStatus } from './transaction-status';

export type TransactionRecord = {
  id: string;
  workspaceId: string;
  agentId: string;
  paymentRequestId: string;
  amountBaseUnits: string;
  asset: string;
  network: string;
  providerId: string;
  status: TransactionStatus;
  settlementReference: string | null;
  failureDetail: string | null;
  createdBySubject: string;
  correlationId: string | null;
  submittedAt: Date | null;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};
