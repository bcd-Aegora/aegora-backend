import type { Decision } from '../../policies/domain/decision';
import type { ReasonCode } from '../../policies/domain/reason-codes';

export type PreflightResult = {
  requestId: string;
  decisionId: string;
  decision: Decision;
  reasonCodes: ReasonCode[];
  policyId: string;
  policyVersion: number;
  policyHash: string;
  approvalId: string | null;
  evaluatedAt: string;
  correlationId: string | null;
};
