jest.mock('../../infrastructure/database/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

import { ErrorCodes } from '../../app/errors/error-codes';
import { PrismaWorkspaceAccess } from './prisma-workspace-access';
import { WorkspacePermissions } from './workspace-permissions';

type KeyRecord = {
  workspaceId: string;
  scopes: string[];
  revokedAt: Date | null;
};

function createAccess(options: {
  keys?: Record<string, KeyRecord>;
  memberships?: Record<string, string>;
}) {
  const keys = options.keys ?? {};
  const memberships = options.memberships ?? {};
  const membershipLookup = jest.fn(
    async ({
      where,
    }: {
      where: {
        workspaceId_userSubject: { workspaceId: string; userSubject: string };
      };
    }) => {
      const { workspaceId, userSubject } = where.workspaceId_userSubject;
      const role = memberships[`${workspaceId}::${userSubject}`];
      return role ? { id: 'membership', role } : null;
    },
  );
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const prisma: any = {
    workspaceApiKey: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        keys[where.id] ?? null,
    },
    workspaceMembership: { findUnique: membershipLookup },
  };
  return { access: new PrismaWorkspaceAccess(prisma), membershipLookup };
}

async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('expected the call to reject');
}

const activeKey: KeyRecord = {
  workspaceId: 'ws_1',
  scopes: [WorkspacePermissions.PREFLIGHT_RUN],
  revokedAt: null,
};

describe('PrismaWorkspaceAccess with API key principals', () => {
  it('allows a granted scope in the key workspace without a membership row', async () => {
    const { access, membershipLookup } = createAccess({
      keys: { key_1: activeKey },
    });

    await expect(
      access.assertCan(
        'apikey:key_1',
        'ws_1',
        WorkspacePermissions.PREFLIGHT_RUN,
      ),
    ).resolves.toBeUndefined();
    expect(membershipLookup).not.toHaveBeenCalled();
  });

  it('denies a permission outside the key scopes', async () => {
    const { access } = createAccess({ keys: { key_1: activeKey } });

    await expect(
      rejectionOf(
        access.assertCan(
          'apikey:key_1',
          'ws_1',
          WorkspacePermissions.PAYMENTS_EXECUTE,
        ),
      ),
    ).resolves.toMatchObject({ code: ErrorCodes.WORKSPACE_ROLE_DENIED });
  });

  it('never inherits the creator membership', async () => {
    const { access } = createAccess({
      keys: { key_1: { ...activeKey, scopes: [] } },
      memberships: { 'ws_1::auth0|owner': 'OWNER' },
    });

    await expect(
      rejectionOf(
        access.assertCan(
          'apikey:key_1',
          'ws_1',
          WorkspacePermissions.APPROVALS_DECIDE,
        ),
      ),
    ).resolves.toMatchObject({ code: ErrorCodes.WORKSPACE_ROLE_DENIED });
  });

  it('denies a key used against another workspace', async () => {
    const { access } = createAccess({ keys: { key_1: activeKey } });

    await expect(
      rejectionOf(
        access.assertCan(
          'apikey:key_1',
          'ws_2',
          WorkspacePermissions.PREFLIGHT_RUN,
        ),
      ),
    ).resolves.toMatchObject({ code: ErrorCodes.WORKSPACE_ACCESS_DENIED });
  });

  it('denies a revoked key for both membership and permission checks', async () => {
    const { access } = createAccess({
      keys: { key_1: { ...activeKey, revokedAt: new Date() } },
    });

    await expect(
      rejectionOf(access.assertMember('apikey:key_1', 'ws_1')),
    ).resolves.toMatchObject({ code: ErrorCodes.WORKSPACE_ACCESS_DENIED });
    await expect(
      rejectionOf(
        access.assertCan(
          'apikey:key_1',
          'ws_1',
          WorkspacePermissions.PREFLIGHT_RUN,
        ),
      ),
    ).resolves.toMatchObject({ code: ErrorCodes.WORKSPACE_ACCESS_DENIED });
  });

  it('denies an unknown key id', async () => {
    const { access } = createAccess({});

    await expect(
      rejectionOf(access.assertMember('apikey:missing', 'ws_1')),
    ).resolves.toMatchObject({ code: ErrorCodes.WORKSPACE_ACCESS_DENIED });
  });

  it('lets an active key pass the workspace membership gate for its own workspace', async () => {
    const { access } = createAccess({ keys: { key_1: activeKey } });

    await expect(
      access.assertMember('apikey:key_1', 'ws_1'),
    ).resolves.toBeUndefined();
  });
});

describe('PrismaWorkspaceAccess with human subjects', () => {
  it('uses the role matrix for a member', async () => {
    const { access } = createAccess({
      memberships: { 'ws_1::auth0|dev': 'DEVELOPER' },
    });

    await expect(
      rejectionOf(
        access.assertCan(
          'auth0|dev',
          'ws_1',
          WorkspacePermissions.APPROVALS_DECIDE,
        ),
      ),
    ).resolves.toMatchObject({ code: ErrorCodes.WORKSPACE_ROLE_DENIED });
  });

  it('denies a non-member', async () => {
    const { access } = createAccess({});

    await expect(
      rejectionOf(access.assertMember('auth0|stranger', 'ws_1')),
    ).resolves.toMatchObject({ code: ErrorCodes.WORKSPACE_ACCESS_DENIED });
  });
});
