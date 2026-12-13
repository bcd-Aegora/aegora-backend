import {
  ROLE_PERMISSIONS,
  WorkspacePermissions,
  WorkspaceRoles,
  roleAllows,
  type WorkspacePermission,
  type WorkspaceRoleName,
} from './workspace-permissions';

describe('roleAllows Matrix A', () => {
  const expected: Record<
    WorkspacePermission,
    Record<WorkspaceRoleName, boolean>
  > = {
    [WorkspacePermissions.AGENTS_READ]: {
      OWNER: true,
      ADMIN: true,
      DEVELOPER: true,
      REVIEWER: true,
    },
    [WorkspacePermissions.AGENTS_WRITE]: {
      OWNER: true,
      ADMIN: false,
      DEVELOPER: false,
      REVIEWER: false,
    },
    [WorkspacePermissions.AGENTS_LIFECYCLE]: {
      OWNER: true,
      ADMIN: false,
      DEVELOPER: false,
      REVIEWER: false,
    },
    [WorkspacePermissions.POLICIES_READ]: {
      OWNER: true,
      ADMIN: true,
      DEVELOPER: true,
      REVIEWER: true,
    },
    [WorkspacePermissions.POLICIES_WRITE]: {
      OWNER: true,
      ADMIN: true,
      DEVELOPER: false,
      REVIEWER: false,
    },
    [WorkspacePermissions.PREFLIGHT_RUN]: {
      OWNER: true,
      ADMIN: true,
      DEVELOPER: true,
      REVIEWER: false,
    },
    [WorkspacePermissions.APPROVALS_READ]: {
      OWNER: true,
      ADMIN: true,
      DEVELOPER: false,
      REVIEWER: true,
    },
    [WorkspacePermissions.APPROVALS_DECIDE]: {
      OWNER: true,
      ADMIN: true,
      DEVELOPER: false,
      REVIEWER: false,
    },
    [WorkspacePermissions.PAYMENTS_READ]: {
      OWNER: true,
      ADMIN: true,
      DEVELOPER: true,
      REVIEWER: true,
    },
    [WorkspacePermissions.PAYMENTS_EXECUTE]: {
      OWNER: true,
      ADMIN: true,
      DEVELOPER: true,
      REVIEWER: false,
    },
    [WorkspacePermissions.PROVIDERS_WRITE_URL_SERVICE]: {
      OWNER: true,
      ADMIN: true,
      DEVELOPER: false,
      REVIEWER: false,
    },
    [WorkspacePermissions.PROVIDERS_READ]: {
      OWNER: true,
      ADMIN: true,
      DEVELOPER: true,
      REVIEWER: true,
    },
    [WorkspacePermissions.PROVIDERS_WRITE]: {
      OWNER: true,
      ADMIN: true,
      DEVELOPER: true,
      REVIEWER: false,
    },
    [WorkspacePermissions.MEMBERS_READ]: {
      OWNER: true,
      ADMIN: true,
      DEVELOPER: true,
      REVIEWER: true,
    },
    [WorkspacePermissions.MEMBERS_WRITE]: {
      OWNER: true,
      ADMIN: false,
      DEVELOPER: false,
      REVIEWER: false,
    },
    [WorkspacePermissions.CHAIN_SYNC_MANAGE]: {
      OWNER: true,
      ADMIN: true,
      DEVELOPER: false,
      REVIEWER: false,
    },
  };

  for (const permission of Object.values(WorkspacePermissions)) {
    for (const role of Object.values(WorkspaceRoles)) {
      it(`${role} ${expected[permission][role] ? 'allows' : 'denies'} ${permission}`, () => {
        expect(roleAllows(role, permission)).toBe(expected[permission][role]);
      });
    }
  }

  it('OWNER has every defined permission', () => {
    for (const permission of Object.values(WorkspacePermissions)) {
      expect(ROLE_PERMISSIONS.OWNER).toContain(permission);
    }
  });
});
