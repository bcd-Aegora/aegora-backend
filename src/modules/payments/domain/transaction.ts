import type { Decision } from '../../policies/domain/decision';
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
  /** Joined from policy decision when available (read path). */
  decision: Decision | null;
  reasonCodes: readonly string[];
  policyVersion: number | null;
  policyHash: string | null;
  approvalId: string | null;
};
