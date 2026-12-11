import { ErrorCodes } from '../../../app/errors/error-codes';
import { InMemoryWorkspaceAccess } from '../../identity/in-memory-workspace-access';
import { InMemoryChainSyncJobStore } from '../infrastructure/in-memory-chain-sync-job.store';
import type { ChainSyncStoredJob } from '../ports/chain-sync-job.store';
import { ChainSyncRecoveryService } from './chain-sync-recovery.service';
import { ChainSyncSweeper } from './chain-sync-sweeper';

const T0 = new Date('2026-12-11T10:00:00.000Z');
const minutes = (n: number) => new Date(T0.getTime() + n * 60_000);

describe('chain-sync recovery', () => {
  const workspaceId = 'ws_1';

  let store: InMemoryChainSyncJobStore;
  let clock: Date;
  let dispatched: Array<{ id: string; again?: boolean }>;
  let queueUp: boolean;
  let access: InMemoryWorkspaceAccess;
  let recovery: ChainSyncRecoveryService;
  let sweeper: ChainSyncSweeper;

  async function job(
    status: ChainSyncStoredJob['status'],
    ws = workspaceId,
  ): Promise<string> {
    const created = await store.create({
      workspaceId: ws,
      entityType: 'AGENT',
      entityId: `agent_${Math.random()}`,
      operation: 'SET_AGENT_STATUS',
      payload: { status: 'PAUSED' },
    });
    if (status === 'PENDING') return created.id;
    await store.claimForProcessing(created.id);
    if (status === 'FAILED') await store.markFailed(created.id, 'boom');
    if (status === 'SUCCEEDED') await store.markSucceeded(created.id, '0x1');
    return created.id;
  }

  beforeEach(() => {
    store = new InMemoryChainSyncJobStore();
    clock = T0;
    store.now = () => clock;
    dispatched = [];
    queueUp = true;
    const dispatcher = {
      dispatch: (id: string, options?: { again?: boolean }) => {
        dispatched.push({ id, again: options?.again });
        return Promise.resolve(queueUp);
      },
    };
    access = new InMemoryWorkspaceAccess();
    access.seed({ workspaceId, userSubject: 'owner', role: 'OWNER' });
    access.seed({ workspaceId, userSubject: 'admin', role: 'ADMIN' });
    access.seed({ workspaceId, userSubject: 'dev', role: 'DEVELOPER' });
    recovery = new ChainSyncRecoveryService(store, dispatcher, access);
    sweeper = new ChainSyncSweeper(store, dispatcher);
  });

  describe('sweeper', () => {
    it('re-dispatches PENDING jobs untouched for over 5 minutes, once per window', async () => {
      const lost = await job('PENDING');
      clock = minutes(4);
      const fresh = await job('PENDING');

      expect(await sweeper.sweep(minutes(6))).toBe(1);
      expect(dispatched).toEqual([{ id: lost, again: true }]);

      // Touched on dispatch: not sent again a minute later.
      clock = minutes(6);
      expect(await sweeper.sweep(minutes(7))).toBe(0);
      expect(dispatched.map((d) => d.id)).not.toContain(fresh);
    });

    it('leaves failed, processing and finished jobs alone', async () => {
      await job('FAILED');
      await job('SUCCEEDED');
      const processing = await job('PENDING');
      await store.claimForProcessing(processing);

      expect(await sweeper.sweep(minutes(30))).toBe(0);
    });

    it('keeps a job for the next sweep when the queue is down', async () => {
      await job('PENDING');
      queueUp = false;
      expect(await sweeper.sweep(minutes(6))).toBe(0);
      queueUp = true;
      expect(await sweeper.sweep(minutes(7))).toBe(1);
    });
  });

  describe('list', () => {
    it('shows FAILED and stuck jobs, newest first, for this workspace only', async () => {
      const failed = await job('FAILED');
      const stuck = await job('PENDING');
      await job('SUCCEEDED');
      await job('FAILED', 'ws_other');
      clock = minutes(10);
      await job('PENDING'); // fresh: not stuck

      const rows = await recovery.listNeedingAttention(
        workspaceId,
        'admin',
        minutes(10),
      );
      expect(rows.map((r) => r.id)).toEqual([stuck, failed]);
    });

    it('is refused to a DEVELOPER', async () => {
      await expect(
        recovery.listNeedingAttention(workspaceId, 'dev'),
      ).rejects.toMatchObject({ code: ErrorCodes.WORKSPACE_ROLE_DENIED });
    });
  });

  describe('retry', () => {
    it('requeues a FAILED job and dispatches it under a new queue id', async () => {
      const id = await job('FAILED');
      const row = await recovery.retry(workspaceId, 'owner', id, minutes(1));

      expect(row.status).toBe('PENDING');
      expect(row.lastError).toBe('boom');
      expect(dispatched).toEqual([{ id, again: true }]);
    });

    it('retries a job stuck in PROCESSING past the stale window', async () => {
      const id = await job('PENDING');
      await store.claimForProcessing(id);
      await recovery.retry(workspaceId, 'owner', id, minutes(6));
      expect(dispatched.map((d) => d.id)).toEqual([id]);
    });

    it.each([
      ['SUCCEEDED', 'it is SUCCEEDED'],
      ['PENDING', 'it is still in progress'],
    ] as const)('refuses a %s job: %s', async (status, why) => {
      const id = await job(status);
      await expect(
        recovery.retry(workspaceId, 'owner', id, minutes(1)),
      ).rejects.toMatchObject({
        code: ErrorCodes.CHAIN_SYNC_JOB_NOT_RETRYABLE,
        httpStatus: 409,
        message: `This chain sync job cannot be retried: ${why}`,
      });
      expect(dispatched).toEqual([]);
    });

    it("treats another workspace's job as not found", async () => {
      const id = await job('FAILED', 'ws_other');
      await expect(
        recovery.retry(workspaceId, 'owner', id),
      ).rejects.toMatchObject({
        code: ErrorCodes.CHAIN_SYNC_JOB_NOT_FOUND,
        httpStatus: 404,
      });
      expect((await store.findById(id))?.status).toBe('FAILED');
    });

    it('is refused to a DEVELOPER without touching the job', async () => {
      const id = await job('FAILED');
      await expect(
        recovery.retry(workspaceId, 'dev', id),
      ).rejects.toMatchObject({ code: ErrorCodes.WORKSPACE_ROLE_DENIED });
      expect((await store.findById(id))?.status).toBe('FAILED');
    });

    it('reports 503 when the queue is down; the sweeper picks it up later', async () => {
      const id = await job('FAILED');
      queueUp = false;
      await expect(
        recovery.retry(workspaceId, 'owner', id, minutes(1)),
      ).rejects.toMatchObject({ httpStatus: 503 });
      expect((await store.findById(id))?.status).toBe('PENDING');
    });
  });
});
