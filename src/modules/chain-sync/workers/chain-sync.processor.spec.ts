import type { Job } from 'bullmq';
import type { ApplyChainSyncService } from '../application/apply-chain-sync.service';
import {
  ChainSyncProcessor,
  type ChainSyncJobPayload,
} from './chain-sync.processor';

describe('ChainSyncProcessor', () => {
  function run(attemptsMade: number, attempts: number | undefined) {
    const apply = jest.fn().mockResolvedValue(undefined);
    const processor = new ChainSyncProcessor({
      apply,
    } as unknown as ApplyChainSyncService);
    return processor
      .process({
        id: 'bull_1',
        data: { syncJobId: 'sync_1' },
        attemptsMade,
        opts: { attempts },
      } as unknown as Job<ChainSyncJobPayload>)
      .then(() => apply.mock.calls[0]);
  }

  it.each([
    [0, 5, false],
    [3, 5, false],
    [4, 5, true],
    [0, undefined, true],
  ])(
    'after %i failed attempts of %p, finalAttempt is %p',
    async (attemptsMade, attempts, finalAttempt) => {
      expect(await run(attemptsMade, attempts)).toEqual([
        'sync_1',
        { finalAttempt },
      ]);
    },
  );
});
