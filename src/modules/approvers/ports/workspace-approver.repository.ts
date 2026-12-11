import type { WorkspaceApproverSet } from '../domain/approver-set';

export const WORKSPACE_APPROVER_REPOSITORY = Symbol(
  'WORKSPACE_APPROVER_REPOSITORY',
);

export type WorkspaceApproverRepository = {
  getApproverSet(workspaceId: string): Promise<WorkspaceApproverSet>;
  /**
   * Makes `approvers` the active set and stores the threshold in one transaction.
   * Addresses that drop out are deactivated, never deleted, so the chain-sync job can revoke them.
   */
  replaceApproverSet(input: {
    workspaceId: string;
    approvers: string[];
    threshold: number;
  }): Promise<WorkspaceApproverSet>;
};
