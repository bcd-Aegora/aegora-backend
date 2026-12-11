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

/** A stored approver signature. Rows are insert-only. */
export type ApprovalSignatureRecord = ApprovalSignatureInput & {
  approvalId: string;
  createdAt: Date;
};

export type DecideApprovalInput = {
  id: string;
  status: Extract<ApprovalStatus, 'APPROVED' | 'REJECTED' | 'EXPIRED'>;
  decidedBySubject: string | null;
  decidedAt: Date;
  decisionNote: string | null;
  signature?: ApprovalSignatureInput;
  /**
   * The signing-payload expiry the signature covers. The decision applies only if it is still
   * the stored one, so a payload reissued meanwhile cannot leave a signature nothing can settle.
   */
  signedAuthorizationExpiresAt?: Date;
};

export type ApprovalRepository = {
  create(input: CreateApprovalInput): Promise<ApprovalRecord>;
  findById(id: string): Promise<ApprovalRecord | null>;
  listByWorkspace(
    workspaceId: string,
    status?: ApprovalStatus,
  ): Promise<ApprovalRecord[]>;
  /** Sets the signing-payload expiry of a PENDING approval. False when it is no longer PENDING. */
  setAuthorizationExpiresAt(id: string, expiresAt: Date): Promise<boolean>;
  /**
   * Decides a PENDING approval and stores its signature in the same transaction. Null when the
   * approval does not exist, is no longer PENDING, or its signing payload was reissued.
   */
  decide(input: DecideApprovalInput): Promise<ApprovalRecord | null>;
  listSignatures(approvalId: string): Promise<ApprovalSignatureRecord[]>;
};
