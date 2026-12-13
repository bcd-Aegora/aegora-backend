import type { Decision } from '../../policies/domain/decision';
import type { ProviderTrustSnapshot } from '../../policies/domain/evaluate-policy';
import type { ReasonCode } from '../../policies/domain/reason-codes';
import type { DecisionCounts } from '../domain/decision-counts';
import type { PreflightResult } from '../domain/preflight-result';

export const PREFLIGHT_DECISION_REPOSITORY = Symbol(
  'PREFLIGHT_DECISION_REPOSITORY',
);

export type StoredPreflight = {
  requestId: string;
  workspaceId: string;
  agentId: string;
  idempotencyKey: string;
  requestFingerprint: string;
  result: PreflightResult;
};

export type PersistPreflightInput = {
  workspaceId: string;
  agentId: string;
  idempotencyKey: string;
  /** Stable id when budget reservation already allocated one. */
  paymentRequestId?: string;
  amountBaseUnits: string;
  asset: string;
  network: string;
  providerId: string;
  category: string | null;
  /** Catalog payTo at decision time; null when unresolved. */
  payToSnapshot: string | null;
  requestFingerprint: string;
  orderId: string | null;
  createdBySubject: string;
  correlationId: string | null;
  policyId: string;
  policyVersion: number;
  policyHash: string;
  decision: Decision;
  reasonCodes: ReasonCode[];
  trustEvidence: ProviderTrustSnapshot;
  evaluatedAt: Date;
  /** When decision is REVIEW, create a pending approval that expires at this time. */
  approvalExpiresAt: Date | null;
  /** Called once, only by the call that actually created the approval. */
  onApprovalCreated?: (approvalId: string) => void;
};

export type PreflightDecisionRepository = {
  findByIdempotencyKey(
    workspaceId: string,
    agentId: string,
    idempotencyKey: string,
  ): Promise<StoredPreflight | null>;
  persist(input: PersistPreflightInput): Promise<PreflightResult>;
  /** Decisions evaluated from `from` up to, not including, `to`. */
  countByDecision(
    workspaceId: string,
    from: Date,
    to: Date,
  ): Promise<DecisionCounts>;
};
