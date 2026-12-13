import { ErrorCodes } from '../../../app/errors/error-codes';
import { InMemoryWorkspaceAccess } from '../../identity/in-memory-workspace-access';
import { ReadinessService } from '../../health/readiness.service';
import type { ReadinessProbe } from '../../health/readiness-probe';
import type { OpsActivityReader } from '../ports/ops-activity.reader';
import type { OpsChainProbe } from '../ports/ops-chain-probe.port';
import { OpsStatusService, PAYMENT_WINDOW_MS } from './ops-status.service';

const NOW = new Date('2026-12-11T12:00:00.000Z');

describe('OpsStatusService', () => {
  const workspaceId = 'ws_1';
  let access: InMemoryWorkspaceAccess;
  let postgresUp: boolean;
  let paymentsSince: Date | null;
  let service: OpsStatusService;

  beforeEach(() => {
    access = new InMemoryWorkspaceAccess();
    access.seed({ workspaceId, userSubject: 'owner', role: 'OWNER' });
    access.seed({ workspaceId, userSubject: 'admin', role: 'ADMIN' });
    access.seed({ workspaceId, userSubject: 'dev', role: 'DEVELOPER' });
    access.seed({ workspaceId, userSubject: 'reviewer', role: 'REVIEWER' });
    postgresUp = true;
    paymentsSince = null;

    const probes: ReadinessProbe[] = [
      {
        name: 'postgres',
        kind: 'required',
        ping: async () => {
          if (!postgresUp) throw new Error('ECONNREFUSED');
        },
      } as ReadinessProbe,
    ];
    const chain: OpsChainProbe = {
      snapshot: async () => ({ configured: false }),
    };
    const activity: OpsActivityReader = {
      chainSync: async () => ({
        pending: 1,
        processing: 0,
        failed: 0,
        stuck: 0,
        oldestOpenCreatedAt: NOW,
      }),
      payments: async (_ws, since) => {
        paymentsSince = since;
        return {
          byStatus: {
            CREATED: 0,
            SUBMITTED: 0,
            SETTLED: 2,
            FAILED: 0,
            UNCERTAIN: 0,
          },
          uncertain: [],
          stuckSubmitted: 0,
        };
      },
      webhooks: async () => ({ failed: 0, retrying: 0 }),
    };
    service = new OpsStatusService(
      access,
      new ReadinessService(probes),
      chain,
      activity,
    );
  });

  it.each(['owner', 'admin'])(
    'serves %s a healthy status over the last 24 hours',
    async (who) => {
      const status = await service.status({
        workspaceId,
        userSubject: who,
        now: NOW,
      });
      expect(status.overall).toBe('ok');
      expect(status.issues).toEqual([]);
      expect(status.payments.windowHours).toBe(24);
      expect(paymentsSince).toEqual(
        new Date(NOW.getTime() - PAYMENT_WINDOW_MS),
      );
      expect(status.dependencies).toEqual([
        expect.objectContaining({ name: 'postgres', status: 'ok' }),
      ]);
    },
  );

  it.each(['dev', 'reviewer'])(
    'refuses %s: wallet balances are operator data',
    async (who) => {
      await expect(
        service.status({ workspaceId, userSubject: who, now: NOW }),
      ).rejects.toMatchObject({
        code: ErrorCodes.WORKSPACE_ROLE_DENIED,
      });
    },
  );

  it('refuses a non-member', async () => {
    await expect(
      service.status({ workspaceId, userSubject: 'stranger', now: NOW }),
    ).rejects.toMatchObject({ code: ErrorCodes.WORKSPACE_ACCESS_DENIED });
  });

  it('reports a required dependency that is down instead of failing with 503', async () => {
    postgresUp = false;
    const status = await service.status({
      workspaceId,
      userSubject: 'owner',
      now: NOW,
    });
    expect(status.overall).toBe('critical');
    expect(status.issues[0].code).toBe('DEPENDENCY_DOWN');
    expect(status.dependencies[0]).toMatchObject({
      name: 'postgres',
      status: 'down',
    });
  });
});
