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

export type DecideApprovalInput = {
  id: string;
  status: Extract<ApprovalStatus, 'APPROVED' | 'REJECTED' | 'EXPIRED'>;
  decidedBySubject: string | null;
  decidedAt: Date;
  decisionNote: string | null;
};

export type ApprovalSignatureRecord = {
  approvalId: string;
  signerAddress: string;
  signature: string;
  createdAt: Date;
};

export type ApprovalRepository = {
  create(input: CreateApprovalInput): Promise<ApprovalRecord>;
  findById(id: string): Promise<ApprovalRecord | null>;
  listByWorkspace(
    workspaceId: string,
    status?: ApprovalStatus,
  ): Promise<ApprovalRecord[]>;
  decide(input: DecideApprovalInput): Promise<ApprovalRecord | null>;
  listSignatures(approvalId: string): Promise<ApprovalSignatureRecord[]>;
  addSignature(
    input: Omit<ApprovalSignatureRecord, 'createdAt'>,
  ): Promise<ApprovalSignatureRecord>;
};
