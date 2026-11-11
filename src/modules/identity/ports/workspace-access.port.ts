import type { WorkspacePermission } from '../workspace-permissions';

export const WORKSPACE_ACCESS = Symbol('WORKSPACE_ACCESS');

export type WorkspaceAccess = {
  assertMember(userSubject: string, workspaceId: string): Promise<void>;
  assertCan(
    userSubject: string,
    workspaceId: string,
    permission: WorkspacePermission,
  ): Promise<void>;
};
