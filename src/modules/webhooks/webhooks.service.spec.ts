jest.mock('../../infrastructure/database/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

import { randomBytes } from 'node:crypto';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { ErrorCodes } from '../../app/errors/error-codes';
import { InMemoryWorkspaceAccess } from '../identity/in-memory-workspace-access';
import { WorkspaceRoles } from '../identity/workspace-permissions';
import { encryptSigningSecret } from './webhook-secret-cipher';
import { verifyWebhookSignature } from './webhook-signature';
import { WebhooksService } from './webhooks.service';
import type { WebhookUrlPolicy } from './webhook-url-policy';

type HookRow = {
  id: string;
  workspaceId: string;
  url: string;
  events: string[];
  secretPrefix: string;
  secretCiphertext: string | null;
  secretIv: string | null;
  secretAuthTag: string | null;
  encryptionKeyVersion: number | null;
  active: boolean;
  createdBySubject: string;
  createdAt: Date;
};

const KEY = randomBytes(32);
const DEVELOPMENT: WebhookUrlPolicy = { production: false };
const PRODUCTION: WebhookUrlPolicy = { production: true };

function createHarness(
  secretKey: Buffer | null = KEY,
  policy: WebhookUrlPolicy = DEVELOPMENT,
) {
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

  return {
    service: new WebhooksService(prisma, access, secretKey, policy),
    rows,
  };
}

/** A row as it was stored before this fix: signed with a hash, no ciphertext. */
function legacyRow(overrides: Partial<HookRow> = {}): HookRow {
  return {
    id: 'wh_legacy',
    workspaceId: 'ws_1',
    url: 'https://example.com/legacy',
    events: ['payment.settled'],
    secretPrefix: 'whsec_legacy1',
    secretCiphertext: null,
    secretIv: null,
    secretAuthTag: null,
    encryptionKeyVersion: null,
    active: true,
    createdBySubject: 'dev_1',
    createdAt: new Date(),
    ...overrides,
  };
}

type Received = { headers: IncomingHttpHeaders; body: string };

/** A real local HTTP receiver, so signatures are checked over the wire. */
async function startReceiver(statusCode = 200, location?: string) {
  const received: Received[] = [];
  const server: Server = createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => (body += chunk));
    req.on('end', () => {
      received.push({ headers: req.headers, body });
      res.statusCode = statusCode;
      if (location) res.setHeader('location', location);
      res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/hook`,
    received,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

describe('WebhooksService', () => {
  const receivers: Array<{ close: () => Promise<void> }> = [];

  async function receiver(statusCode?: number, location?: string) {
    const r = await startReceiver(statusCode, location);
    receivers.push(r);
    return r;
  }

  afterEach(async () => {
    await Promise.all(receivers.splice(0).map((r) => r.close()));
  });

  it('registers a webhook, returns signingSecret once, and deletes it', async () => {
    const { service, rows } = createHarness();
    const created = await service.create({
      workspaceId: 'ws_1',
      actorSubject: 'dev_1',
      url: 'https://example.com/hook',
      events: ['approval.approved', 'payment.settled'],
    });

    expect(created.signingSecret).toMatch(/^whsec_[a-f0-9]{48}$/);

    const listed = await service.list('ws_1', 'rev_1');
    expect(listed).toHaveLength(1);
    expect('signingSecret' in listed[0]).toBe(false);

    await service.remove('ws_1', 'dev_1', created.id);
    expect(rows.size).toBe(0);
  });

  it('stores the signing secret encrypted, never in plaintext or as a hash', async () => {
    const { service, rows } = createHarness();
    const created = await service.create({
      workspaceId: 'ws_1',
      actorSubject: 'dev_1',
      url: 'https://example.com/hook',
      events: ['payment.settled'],
    });

    const row = rows.get(created.id)!;
    expect(JSON.stringify(row)).not.toContain(created.signingSecret);
    expect(row.secretCiphertext).toBeTruthy();
    expect(row.secretIv).toBeTruthy();
    expect(row.secretAuthTag).toBeTruthy();
    expect(row.encryptionKeyVersion).toBe(1);
    expect(row).not.toHaveProperty('secretHash');
  });

  it('signs fan-out deliveries with the secret the receiver was shown', async () => {
    const hook = await receiver();
    const { service } = createHarness();
    const created = await service.create({
      workspaceId: 'ws_1',
      actorSubject: 'dev_1',
      url: hook.url,
      events: ['payment.settled'],
    });

    await service.dispatchEvent('ws_1', 'payment.settled', { amount: '1000' });

    expect(hook.received).toHaveLength(1);
    const [sent] = hook.received;
    expect(sent.headers['x-aegora-event']).toBe('payment.settled');
    expect(
      verifyWebhookSignature({
        secret: created.signingSecret,
        header: sent.headers['x-aegora-signature'] as string,
        body: sent.body,
      }),
    ).toBe(true);
    expect(
      verifyWebhookSignature({
        secret: 'whsec_not_the_secret',
        header: sent.headers['x-aegora-signature'] as string,
        body: sent.body,
      }),
    ).toBe(false);
  });

  it('signs test deliveries with the secret the receiver was shown', async () => {
    const hook = await receiver();
    const { service } = createHarness();
    const created = await service.create({
      workspaceId: 'ws_1',
      actorSubject: 'dev_1',
      url: hook.url,
      events: ['payment.settled'],
    });

    const result = await service.testDelivery('ws_1', 'dev_1', created.id);

    expect(result).toMatchObject({ ok: true, statusCode: 200 });
    const [sent] = hook.received;
    expect(sent.headers['x-aegora-event']).toBe('webhook.test');
    expect(
      verifyWebhookSignature({
        secret: created.signingSecret,
        header: sent.headers['x-aegora-signature'] as string,
        body: sent.body,
      }),
    ).toBe(true);
  });

  it('reports a non-2xx test delivery and does not follow redirects', async () => {
    const hook = await receiver(302, 'http://169.254.169.254/latest/');
    const { service } = createHarness();
    const created = await service.create({
      workspaceId: 'ws_1',
      actorSubject: 'dev_1',
      url: hook.url,
      events: ['payment.settled'],
    });

    const result = await service.testDelivery('ws_1', 'dev_1', created.id);

    expect(result).toMatchObject({ ok: false, statusCode: 302 });
    expect(hook.received).toHaveLength(1);
  });

  it('does not deliver to legacy rows that have no recoverable secret', async () => {
    const hook = await receiver();
    const { service, rows } = createHarness();
    rows.set('wh_legacy', legacyRow({ url: hook.url }));

    await service.dispatchEvent('ws_1', 'payment.settled', {});

    expect(hook.received).toHaveLength(0);
  });

  it('refuses a test delivery to a legacy row and says to recreate it', async () => {
    const hook = await receiver();
    const { service, rows } = createHarness();
    rows.set('wh_legacy', legacyRow({ url: hook.url }));

    await expect(
      service.testDelivery('ws_1', 'dev_1', 'wh_legacy'),
    ).rejects.toMatchObject({
      code: ErrorCodes.WEBHOOK_LEGACY_SECRET,
      httpStatus: 409,
    });
    expect(hook.received).toHaveLength(0);
  });

  it('does not deliver a secret ciphertext that was copied to another workspace', async () => {
    const hook = await receiver();
    const { service, rows } = createHarness();
    const borrowed = encryptSigningSecret(
      'whsec_borrowed_from_ws_1',
      KEY,
      'ws_1',
    );
    rows.set(
      'wh_copied',
      legacyRow({
        id: 'wh_copied',
        workspaceId: 'ws_2',
        url: hook.url,
        secretCiphertext: borrowed.ciphertext,
        secretIv: borrowed.iv,
        secretAuthTag: borrowed.authTag,
        encryptionKeyVersion: borrowed.keyVersion,
      }),
    );

    await service.dispatchEvent('ws_2', 'payment.settled', {});

    expect(hook.received).toHaveLength(0);
  });

  it('refuses to create a webhook when no encryption key is configured', async () => {
    const { service, rows } = createHarness(null);

    await expect(
      service.create({
        workspaceId: 'ws_1',
        actorSubject: 'dev_1',
        url: 'https://example.com/hook',
        events: ['payment.settled'],
      }),
    ).rejects.toMatchObject({
      code: ErrorCodes.WEBHOOK_SIGNING_UNAVAILABLE,
      httpStatus: 503,
    });
    expect(rows.size).toBe(0);
  });

  it('refuses internal targets at creation in production, and stores nothing', async () => {
    const { service, rows } = createHarness(KEY, PRODUCTION);

    for (const url of [
      'http://hooks.example.com/hook',
      'https://127.0.0.1/hook',
      'https://10.0.0.5/hook',
      'https://169.254.169.254/latest/meta-data',
    ]) {
      await expect(
        service.create({
          workspaceId: 'ws_1',
          actorSubject: 'dev_1',
          url,
          events: ['payment.settled'],
        }),
      ).rejects.toMatchObject({
        code: ErrorCodes.VALIDATION_ERROR,
        httpStatus: 400,
      });
    }
    expect(rows.size).toBe(0);
  });

  it('keeps a fan-out best-effort: an unreachable receiver does not throw', async () => {
    const { service } = createHarness();
    await service.create({
      workspaceId: 'ws_1',
      actorSubject: 'dev_1',
      url: 'http://127.0.0.1:1/unreachable',
      events: ['payment.settled'],
    });

    await expect(
      service.dispatchEvent('ws_1', 'payment.settled', {}),
    ).resolves.toBeUndefined();
  });
});
