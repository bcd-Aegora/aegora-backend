import type { WorkspaceRoleName } from '../../identity/workspace-permissions';
import type {
  ApproverSnapshotReader,
  MemberApproverState,
} from '../ports/approver-snapshot.reader';

export class InMemoryApproverSnapshotReader implements ApproverSnapshotReader {
  private readonly roles = new Map<string, WorkspaceRoleName>();
  private readonly wallets = new Map<string, string>();

  setMemberRole(
    workspaceId: string,
    userSubject: string,
    role: WorkspaceRoleName | null,
  ): void {
    const key = `${workspaceId}:${userSubject}`;
    if (role === null) {
      this.roles.delete(key);
    } else {
      this.roles.set(key, role);
    }
  }

  setUserWallet(userSubject: string, address: string | null): void {
    if (address === null) {
      this.wallets.delete(userSubject);
    } else {
      this.wallets.set(userSubject, address);
    }
  }

  async getMemberApproverState(
    workspaceId: string,
    userSubject: string,
  ): Promise<MemberApproverState> {
    return {
      role: this.roles.get(`${workspaceId}:${userSubject}`) ?? null,
      linkedWalletAddress: this.wallets.get(userSubject) ?? null,
    };
  }
}
