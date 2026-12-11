export const WORKSPACE_APPROVER_SNAPSHOT_READER = Symbol(
  'WORKSPACE_APPROVER_SNAPSHOT_READER',
);

export type WorkspaceApproverSnapshot = {
  workspaceId: string;
  /** `null` until a threshold has been configured for the workspace. */
  threshold: number | null;
  /**
   * Every approver row the workspace has ever had. `active: false` rows are
   * revoked on-chain so a removed approver cannot still sign REVIEW approvals.
   */
  approvers: { address: string; active: boolean }[];
};

export type WorkspaceApproverSnapshotReader = {
  getSnapshot(workspaceId: string): Promise<WorkspaceApproverSnapshot>;
};
