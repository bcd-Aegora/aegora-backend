export const WORKSPACE_ACCESS = Symbol('WORKSPACE_ACCESS');

export type WorkspaceAccess = {
  assertMember(userSubject: string, workspaceId: string): Promise<void>;
};
