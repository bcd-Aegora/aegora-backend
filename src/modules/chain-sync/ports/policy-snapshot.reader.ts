export const POLICY_SNAPSHOT_READER = Symbol('POLICY_SNAPSHOT_READER');

export type PolicySnapshot = {
  id: string;
  agentId: string;
  workspaceId: string;
  version: number;
  policyHash: string;
  approvalThresholdBaseUnits: string;
  perTransactionMaxBaseUnits: string;
  expiresAt: Date | null;
};

export type PolicySnapshotReader = {
  getById(policyId: string): Promise<PolicySnapshot | null>;
  getActiveForAgent(agentId: string): Promise<PolicySnapshot | null>;
};
