import type { PaymentApprovalSignatureInput } from './payment-manager.port';

export const APPROVAL_EVIDENCE_READER = Symbol('APPROVAL_EVIDENCE_READER');

export type ReviewApprovalEvidence = {
  authorizationExpiresAt: Date;
  approvals: PaymentApprovalSignatureInput[];
};

/**
 * Loads and re-verifies off-chain EIP-712 approval signatures for REVIEW
 * settlement in rpc-v2 mode (ADR-0018).
 */
export interface ApprovalEvidenceReader {
  loadVerifiedReviewEvidence(input: {
    workspaceId: string;
    approvalId: string;
    now: Date;
  }): Promise<ReviewApprovalEvidence | null>;
}
