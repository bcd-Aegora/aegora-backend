jest.mock('../../infrastructure/database/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

import { randomBytes } from 'node:crypto';
import { ErrorCodes } from '../../app/errors/error-codes';
import { InMemoryWorkspaceAccess } from '../identity/in-memory-workspace-access';
import { WorkspaceRoles } from '../identity/workspace-permissions';
import { encryptSigningSecret } from './webhook-secret-cipher';
import { verifyWebhookSignature } from './webhook-signature';
import { WebhooksService } from './webhooks.service';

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

function createHarness(secretKey: Buffer | null = KEY) {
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
    service: new WebhooksService(prisma, access, secretKey),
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

describe('WebhooksService', () => {
  let fetchMock: jest.SpiedFunction<typeof fetch>;

  beforeEach(() => {
    fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(null, { status: 200 }));
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  function sentRequest(callIndex = 0) {
    const [url, init] = fetchMock.mock.calls[callIndex];
    const headers = init!.headers as Record<string, string>;
    return {
      url,
      body: init!.body as string,
      signature: headers['x-aegora-signature'],
      event: headers['x-aegora-event'],
    };
  }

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
    const { service } = createHarness();
    const created = await service.create({
      workspaceId: 'ws_1',
      actorSubject: 'dev_1',
      url: 'https://example.com/hook',
      events: ['payment.settled'],
    });

    await service.dispatchEvent('ws_1', 'payment.settled', { amount: '1000' });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const sent = sentRequest();
    expect(sent.url).toBe('https://example.com/hook');
    expect(sent.event).toBe('payment.settled');
    expect(
      verifyWebhookSignature({
        secret: created.signingSecret,
        header: sent.signature,
        body: sent.body,
      }),
    ).toBe(true);
    expect(
      verifyWebhookSignature({
        secret: 'whsec_not_the_secret',
        header: sent.signature,
        body: sent.body,
      }),
    ).toBe(false);
  });

  it('signs test deliveries with the secret the receiver was shown', async () => {
    const { service } = createHarness();
    const created = await service.create({
      workspaceId: 'ws_1',
      actorSubject: 'dev_1',
      url: 'https://example.com/hook',
      events: ['payment.settled'],
    });

    const result = await service.testDelivery('ws_1', 'dev_1', created.id);

    expect(result).toMatchObject({ ok: true, statusCode: 200 });
    const sent = sentRequest();
    expect(sent.event).toBe('webhook.test');
    expect(
      verifyWebhookSignature({
        secret: created.signingSecret,
        header: sent.signature,
        body: sent.body,
      }),
    ).toBe(true);
  });

  it('does not deliver to legacy rows that have no recoverable secret', async () => {
    const { service, rows } = createHarness();
    rows.set('wh_legacy', legacyRow());

    await service.dispatchEvent('ws_1', 'payment.settled', {});

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses a test delivery to a legacy row and says to recreate it', async () => {
    const { service, rows } = createHarness();
    rows.set('wh_legacy', legacyRow());

    await expect(
      service.testDelivery('ws_1', 'dev_1', 'wh_legacy'),
    ).rejects.toMatchObject({
      code: ErrorCodes.WEBHOOK_LEGACY_SECRET,
      httpStatus: 409,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not deliver a secret ciphertext that was copied to another workspace', async () => {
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
        secretCiphertext: borrowed.ciphertext,
        secretIv: borrowed.iv,
        secretAuthTag: borrowed.authTag,
        encryptionKeyVersion: borrowed.keyVersion,
      }),
    );

    await service.dispatchEvent('ws_2', 'payment.settled', {});

    expect(fetchMock).not.toHaveBeenCalled();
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
});
