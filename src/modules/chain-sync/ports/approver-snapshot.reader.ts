import type { WorkspaceRoleName } from '../../identity/workspace-permissions';

export const APPROVER_SNAPSHOT_READER = Symbol('APPROVER_SNAPSHOT_READER');

export type MemberApproverState = {
  /** Current workspace role, or null when the user is no longer a member. */
  role: WorkspaceRoleName | null;
  /** Currently linked EIP-55 wallet address, or null when unlinked. */
  linkedWalletAddress: string | null;
};

export interface ApproverSnapshotReader {
  getMemberApproverState(
    workspaceId: string,
    userSubject: string,
  ): Promise<MemberApproverState>;
}
