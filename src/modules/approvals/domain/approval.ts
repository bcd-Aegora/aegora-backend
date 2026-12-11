import type { ReasonCode } from '../../policies/domain/reason-codes';
import type { ApprovalStatus } from './approval-status';

export type ApprovalRecord = {
  id: string;
  workspaceId: string;
  agentId: string;
  paymentRequestId: string;
  policyDecisionId: string;
  amountBaseUnits: string;
  asset: string;
  network: string;
  providerId: string;
  category: string | null;
  reasonCodes: ReasonCode[];
  policyVersion: number;
  policyHash: string;
  status: ApprovalStatus;
  expiresAt: Date;
  authorizationExpiresAt?: Date | null;
  decidedBySubject: string | null;
  decidedAt: Date | null;
  decisionNote: string | null;
  createdAt: Date;
};
