/**
 * Matrix A workspace RBAC permissions (see aegora-docs/PRD.md §5 / F01).
 */
export const WorkspacePermissions = {
  AGENTS_READ: 'agents:read',
  AGENTS_WRITE: 'agents:write',
  AGENTS_LIFECYCLE: 'agents:lifecycle',
  POLICIES_READ: 'policies:read',
  POLICIES_WRITE: 'policies:write',
  PREFLIGHT_RUN: 'preflight:run',
  APPROVALS_READ: 'approvals:read',
  APPROVALS_DECIDE: 'approvals:decide',
  PAYMENTS_READ: 'payments:read',
  PAYMENTS_EXECUTE: 'payments:execute',
} as const;

export type WorkspacePermission =
  (typeof WorkspacePermissions)[keyof typeof WorkspacePermissions];

export const WorkspaceRoles = {
  OWNER: 'OWNER',
  ADMIN: 'ADMIN',
  DEVELOPER: 'DEVELOPER',
  REVIEWER: 'REVIEWER',
} as const;

export type WorkspaceRoleName =
  (typeof WorkspaceRoles)[keyof typeof WorkspaceRoles];

const ALL_READ_WRITE_LIFECYCLE: readonly WorkspacePermission[] = [
  WorkspacePermissions.AGENTS_READ,
  WorkspacePermissions.AGENTS_WRITE,
  WorkspacePermissions.AGENTS_LIFECYCLE,
  WorkspacePermissions.POLICIES_READ,
  WorkspacePermissions.POLICIES_WRITE,
  WorkspacePermissions.PREFLIGHT_RUN,
  WorkspacePermissions.APPROVALS_READ,
  WorkspacePermissions.APPROVALS_DECIDE,
  WorkspacePermissions.PAYMENTS_READ,
  WorkspacePermissions.PAYMENTS_EXECUTE,
];

export const ROLE_PERMISSIONS: Record<
  WorkspaceRoleName,
  readonly WorkspacePermission[]
> = {
  OWNER: ALL_READ_WRITE_LIFECYCLE,
  ADMIN: [
    WorkspacePermissions.AGENTS_READ,
    WorkspacePermissions.POLICIES_READ,
    WorkspacePermissions.POLICIES_WRITE,
    WorkspacePermissions.PREFLIGHT_RUN,
    WorkspacePermissions.APPROVALS_READ,
    WorkspacePermissions.APPROVALS_DECIDE,
    WorkspacePermissions.PAYMENTS_READ,
    WorkspacePermissions.PAYMENTS_EXECUTE,
  ],
  DEVELOPER: [
    WorkspacePermissions.AGENTS_READ,
    WorkspacePermissions.POLICIES_READ,
    WorkspacePermissions.PREFLIGHT_RUN,
    WorkspacePermissions.PAYMENTS_READ,
    WorkspacePermissions.PAYMENTS_EXECUTE,
  ],
  REVIEWER: [
    WorkspacePermissions.AGENTS_READ,
    WorkspacePermissions.POLICIES_READ,
    WorkspacePermissions.APPROVALS_READ,
    WorkspacePermissions.PAYMENTS_READ,
  ],
};

export function roleAllows(
  role: WorkspaceRoleName,
  permission: WorkspacePermission,
): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}
