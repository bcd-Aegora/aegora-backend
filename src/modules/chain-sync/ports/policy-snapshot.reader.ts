export const POLICY_SNAPSHOT_READER = Symbol('POLICY_SNAPSHOT_READER');

export type PolicySnapshot = {
  id: string;
  agentId: string;
  workspaceId: string;
  version: number;
  policyHash: string;
  perTransactionMaxBaseUnits: string;
  /** Missing in stored rules reads as '0': every payment needs approval. */
  approvalThresholdBaseUnits: string;
  /** Missing in stored rules reads as '0': nothing may be spent per day. */
  dailyBudgetBaseUnits: string;
  /** Missing in stored rules reads as []: no asset is allowed on chain. */
  allowedAssets: string[];
  allowedNetworks: string[];
  expiresAt: Date | null;
};

export type PolicySnapshotReader = {
  getById(policyId: string): Promise<PolicySnapshot | null>;
  getActiveForAgent(agentId: string): Promise<PolicySnapshot | null>;
};
