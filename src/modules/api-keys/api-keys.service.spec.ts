jest.mock('../../infrastructure/database/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

import { InMemoryWorkspaceAccess } from '../identity/in-memory-workspace-access';
import { WorkspaceRoles } from '../identity/workspace-permissions';
import { ApiKeysService, hashApiKey } from './api-keys.service';

type KeyRow = {
  id: string;
  workspaceId: string;
  agentId: string | null;
  name: string;
  keyPrefix: string;
  keyHash: string;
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
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: { revokedAt: Date };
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

  const service = new ApiKeysService(prisma, access);
  return { service, rows };
}

describe('ApiKeysService', () => {
  it('creates a key, stores only its SHA-256 hash, and returns the secret once', async () => {
    const { service, rows } = createHarness();
    const created = await service.create({
      workspaceId: 'ws_1',
      actorSubject: 'dev_1',
      name: 'Bot Key',
      agentId: 'agent_1',
    });

    expect(created.secretKey).toMatch(/^agk_live_[a-f0-9]{48}$/);
    expect(created.keyPrefix).toBe(created.secretKey.slice(0, 16));

    const stored = rows.get(created.id)!;
    expect(stored.keyHash).toBe(hashApiKey(created.secretKey));
    expect(stored.keyHash).not.toBe(created.secretKey);

    const listed = await service.list('ws_1', 'rev_1');
    expect(listed).toHaveLength(1);
    expect('secretKey' in listed[0]).toBe(false);
    expect('keyHash' in listed[0]).toBe(false);
  });

  it('revokes an API key', async () => {
    const { service, rows } = createHarness();
    const created = await service.create({
      workspaceId: 'ws_1',
      actorSubject: 'dev_1',
      name: 'Temp Key',
    });

    await service.revoke('ws_1', 'dev_1', created.id);
    expect(rows.get(created.id)!.revokedAt).toBeInstanceOf(Date);
  });
});
