import type { ReasonCode } from '../../policies/domain/reason-codes';
import type { ApprovalRecord } from '../domain/approval';
import type { ApprovalStatus } from '../domain/approval-status';

export const APPROVAL_REPOSITORY = Symbol('APPROVAL_REPOSITORY');

export type CreateApprovalInput = {
  id?: string;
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
  expiresAt: Date;
};

export type ApprovalSignatureInput = {
  approverAddress: string;
  signature: string;
  digest: string;
};

export type DecideApprovalInput = {
  id: string;
  status: Extract<ApprovalStatus, 'APPROVED' | 'REJECTED' | 'EXPIRED'>;
  decidedBySubject: string | null;
  decidedAt: Date;
  decisionNote: string | null;
  signature?: ApprovalSignatureInput;
};

export type ApprovalRepository = {
  create(input: CreateApprovalInput): Promise<ApprovalRecord>;
  findById(id: string): Promise<ApprovalRecord | null>;
  listByWorkspace(
    workspaceId: string,
    status?: ApprovalStatus,
  ): Promise<ApprovalRecord[]>;
  setAuthorizationExpiresAt?(id: string, expiresAt: Date): Promise<void>;
  decide(input: DecideApprovalInput): Promise<ApprovalRecord | null>;
};
