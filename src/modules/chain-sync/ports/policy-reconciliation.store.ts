export const POLICY_RECONCILIATION_STORE = Symbol(
  'POLICY_RECONCILIATION_STORE',
);

export type PolicyReconciliationRecord = {
  id: string;
  workspaceId: string;
  agentId: string;
  policyId: string;
  policyVersion: number;
  policyHash: string;
  requestedBySubject: string;
  asset: string | null;
  expectedHardLimitBaseUnits: string;
  expectedAutonomousLimitBaseUnits: string;
  chainId: number | null;
  registryAddress: string | null;
  anchorExists: boolean | null;
  anchorVersion: string | null;
  anchorPolicyHash: string | null;
  anchorRevoked: boolean | null;
  currentLimitsConfigured: boolean | null;
  currentHardLimitBaseUnits: string | null;
  currentAutonomousLimitBaseUnits: string | null;
  status: 'PENDING' | 'SUCCEEDED' | 'FAILED' | 'BLOCKED' | 'UNCERTAIN';
  limitsTxHash: string | null;
  limitsTransactionStatus:
    | 'NOT_STARTED'
    | 'NOT_REQUIRED'
    | 'PENDING'
    | 'CONFIRMED'
    | 'FAILED'
    | 'UNCERTAIN';
  verificationStatus: 'NOT_RUN' | 'VERIFIED' | 'FAILED';
  verifiedAt: Date | null;
  errorDetails: string | null;
};

export type CreatePolicyReconciliationRecord = Pick<
  PolicyReconciliationRecord,
  | 'workspaceId'
  | 'agentId'
  | 'policyId'
  | 'policyVersion'
  | 'policyHash'
  | 'requestedBySubject'
  | 'expectedHardLimitBaseUnits'
  | 'expectedAutonomousLimitBaseUnits'
>;

export type UpdatePolicyReconciliationRecord = Partial<
  Pick<
    PolicyReconciliationRecord,
    | 'asset'
    | 'chainId'
    | 'registryAddress'
    | 'anchorExists'
    | 'anchorVersion'
    | 'anchorPolicyHash'
    | 'anchorRevoked'
    | 'currentLimitsConfigured'
    | 'currentHardLimitBaseUnits'
    | 'currentAutonomousLimitBaseUnits'
    | 'status'
    | 'limitsTxHash'
    | 'limitsTransactionStatus'
    | 'verificationStatus'
    | 'verifiedAt'
    | 'errorDetails'
  >
>;

export type PolicyReconciliationStore = {
  create(
    input: CreatePolicyReconciliationRecord,
  ): Promise<PolicyReconciliationRecord>;
  update(
    id: string,
    input: UpdatePolicyReconciliationRecord,
  ): Promise<PolicyReconciliationRecord>;
};
