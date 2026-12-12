jest.mock('../../infrastructure/database/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

import { ErrorCodes } from '../../app/errors/error-codes';
import { InMemoryWorkspaceAccess } from '../identity/in-memory-workspace-access';
import {
  WorkspacePermissions,
  WorkspaceRoles,
} from '../identity/workspace-permissions';
import { ApiKeysService, hashApiKey } from './api-keys.service';

type KeyRow = {
  id: string;
  workspaceId: string;
  agentId: string | null;
  name: string;
  keyPrefix: string;
  keyHash: string;
  scopes: string[];
  createdBySubject: string;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
};

function createHarness() {
  const rows = new Map<string, KeyRow>();
  let seq = 0;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const prisma: any = {
    workspaceApiKey: {
      create: async ({
        data,
      }: {
        data: Omit<KeyRow, 'id' | 'lastUsedAt' | 'revokedAt' | 'createdAt'>;
      }) => {
        const row: KeyRow = {
          id: `key_${++seq}`,
          ...data,
          lastUsedAt: null,
          revokedAt: null,
          createdAt: new Date(),
        };
        rows.set(row.id, row);
        return row;
      },
      findMany: async ({ where }: { where: { workspaceId: string } }) =>
        [...rows.values()].filter((r) => r.workspaceId === where.workspaceId),
      findFirst: async ({
        where,
      }: {
        where: { id: string; workspaceId: string };
      }) => {
        const row = rows.get(where.id);
        return row && row.workspaceId === where.workspaceId ? row : null;
      },
      findUnique: async ({ where }: { where: { keyHash: string } }) =>
        [...rows.values()].find((r) => r.keyHash === where.keyHash) ?? null,
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: Partial<KeyRow>;
      }) => {
        const row = rows.get(where.id)!;
        const updated = { ...row, ...data };
        rows.set(where.id, updated);
        return updated;
      },
    },
  };

  const access = new InMemoryWorkspaceAccess();
  access.seed({
    workspaceId: 'ws_1',
    userSubject: 'dev_1',
    role: WorkspaceRoles.DEVELOPER,
  });
  access.seed({
    workspaceId: 'ws_1',
    userSubject: 'rev_1',
    role: WorkspaceRoles.REVIEWER,
  });
  access.seed({
    workspaceId: 'ws_1',
    userSubject: 'adm_1',
    role: WorkspaceRoles.ADMIN,
  });

  const service = new ApiKeysService(prisma, access);
  return { service, rows };
}

async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('expected the call to reject');
}

describe('ApiKeysService', () => {
  it('creates a scoped key, stores only its hash, and returns the secret once', async () => {
    const { service, rows } = createHarness();
    const created = await service.create({
      workspaceId: 'ws_1',
      actorSubject: 'dev_1',
      name: 'Bot Key',
      agentId: 'agent_1',
      scopes: [
        WorkspacePermissions.PREFLIGHT_RUN,
        WorkspacePermissions.PAYMENTS_EXECUTE,
      ],
    });

    expect(created.secretKey).toMatch(/^agk_live_[a-f0-9]{48}$/);
    expect(created.keyPrefix).toBe(created.secretKey.slice(0, 16));
    expect(created.scopes).toEqual([
      WorkspacePermissions.PREFLIGHT_RUN,
      WorkspacePermissions.PAYMENTS_EXECUTE,
    ]);

    const stored = rows.get(created.id)!;
    expect(stored.keyHash).toBe(hashApiKey(created.secretKey));
    expect(stored.keyHash).not.toBe(created.secretKey);

    const listed = await service.list('ws_1', 'rev_1');
    expect(listed).toHaveLength(1);
    expect(listed[0].scopes).toEqual(created.scopes);
    expect('secretKey' in listed[0]).toBe(false);
    expect('keyHash' in listed[0]).toBe(false);
  });

  it('refuses a scope the creator does not hold', async () => {
    const { service, rows } = createHarness();

    // DEVELOPER has no approvals:read, so the key cannot carry it.
    await expect(
      rejectionOf(
        service.create({
          workspaceId: 'ws_1',
          actorSubject: 'dev_1',
          name: 'Overreach',
          scopes: [WorkspacePermissions.APPROVALS_READ],
        }),
      ),
    ).resolves.toMatchObject({ code: ErrorCodes.WORKSPACE_ROLE_DENIED });
    expect(rows.size).toBe(0);
  });

  it('refuses human-only permissions even for an admin', async () => {
    const { service, rows } = createHarness();

    await expect(
      rejectionOf(
        service.create({
          workspaceId: 'ws_1',
          actorSubject: 'adm_1',
          name: 'Approver',
          scopes: [WorkspacePermissions.APPROVALS_DECIDE],
        }),
      ),
    ).resolves.toMatchObject({ code: ErrorCodes.VALIDATION_ERROR });
    expect(rows.size).toBe(0);
  });

  it('requires at least one scope', async () => {
    const { service } = createHarness();

    await expect(
      rejectionOf(
        service.create({
          workspaceId: 'ws_1',
          actorSubject: 'dev_1',
          name: 'Empty',
          scopes: [],
        }),
      ),
    ).resolves.toMatchObject({ code: ErrorCodes.VALIDATION_ERROR });
  });

  it('verifies a key as its own principal, not as the creator', async () => {
    const { service } = createHarness();
    const created = await service.create({
      workspaceId: 'ws_1',
      actorSubject: 'dev_1',
      name: 'Bot Key',
      agentId: 'agent_1',
      scopes: [WorkspacePermissions.PREFLIGHT_RUN],
    });

    await expect(service.verify(created.secretKey)).resolves.toEqual({
      subject: `apikey:${created.id}`,
      workspaceId: 'ws_1',
      apiKey: { id: created.id, agentId: 'agent_1' },
    });
  });

  it('rejects a key presented with another workspace header', async () => {
    const { service } = createHarness();
    const created = await service.create({
      workspaceId: 'ws_1',
      actorSubject: 'dev_1',
      name: 'Bot Key',
      scopes: [WorkspacePermissions.PREFLIGHT_RUN],
    });

    await expect(
      rejectionOf(service.verify(created.secretKey, 'ws_2')),
    ).resolves.toMatchObject({ code: ErrorCodes.WORKSPACE_ACCESS_DENIED });
  });

  it('rejects a revoked key', async () => {
    const { service } = createHarness();
    const created = await service.create({
      workspaceId: 'ws_1',
      actorSubject: 'dev_1',
      name: 'Temp Key',
      scopes: [WorkspacePermissions.PREFLIGHT_RUN],
    });
    await service.revoke('ws_1', 'dev_1', created.id);

    await expect(
      rejectionOf(service.verify(created.secretKey)),
    ).resolves.toMatchObject({
      code: ErrorCodes.UNAUTHORIZED,
    });
  });

  it('revokes an API key', async () => {
    const { service, rows } = createHarness();
    const created = await service.create({
      workspaceId: 'ws_1',
      actorSubject: 'dev_1',
      name: 'Temp Key',
      scopes: [WorkspacePermissions.PREFLIGHT_RUN],
    });

    await service.revoke('ws_1', 'dev_1', created.id);
    expect(rows.get(created.id)!.revokedAt).toBeInstanceOf(Date);
  });
});
