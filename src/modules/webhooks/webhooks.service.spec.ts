jest.mock('../../infrastructure/database/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

import { InMemoryWorkspaceAccess } from '../identity/in-memory-workspace-access';
import { WorkspaceRoles } from '../identity/workspace-permissions';
import { signWebhookPayload, WebhooksService } from './webhooks.service';

type HookRow = {
  id: string;
  workspaceId: string;
  url: string;
  events: string[];
  secretPrefix: string;
  secretHash: string;
  active: boolean;
  createdBySubject: string;
  createdAt: Date;
};

function createHarness() {
  const rows = new Map<string, HookRow>();
  let seq = 0;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const prisma: any = {
    workspaceWebhook: {
      create: async ({ data }: { data: Omit<HookRow, 'id' | 'createdAt'> }) => {
        const row: HookRow = {
          id: `wh_${++seq}`,
          ...data,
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
      delete: async ({ where }: { where: { id: string } }) => {
        rows.delete(where.id);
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

  return { service: new WebhooksService(prisma, access), rows };
}

describe('WebhooksService', () => {
  it('registers a webhook, returns signingSecret once, and deletes it', async () => {
    const { service, rows } = createHarness();
    const created = await service.create({
      workspaceId: 'ws_1',
      actorSubject: 'dev_1',
      url: 'https://example.com/hook',
      events: ['approval.approved', 'payment.settled'],
    });

    expect(created.signingSecret).toMatch(/^whsec_[a-f0-9]{48}$/);
    expect(rows.get(created.id)!.secretHash).not.toBe(created.signingSecret);

    const listed = await service.list('ws_1', 'rev_1');
    expect(listed).toHaveLength(1);
    expect('signingSecret' in listed[0]).toBe(false);

    await service.remove('ws_1', 'dev_1', created.id);
    expect(rows.size).toBe(0);
  });

  it('produces deterministic HMAC-SHA256 webhook signatures', () => {
    const sig = signWebhookPayload(
      'whsec_test',
      '1700000000',
      '{"event":"payment.settled"}',
    );
    expect(sig).toMatch(/^t=1700000000,v1=[a-f0-9]{64}$/);
  });
});
