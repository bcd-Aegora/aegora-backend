import type { Job } from 'bullmq';
import type { ApplyChainSyncService } from '../application/apply-chain-sync.service';
import type { ChainSyncSweeper } from '../application/chain-sync-sweeper';
import {
  ChainSyncProcessor,
  type ChainSyncJobPayload,
} from './chain-sync.processor';

describe('ChainSyncProcessor', () => {
  function setup() {
    const apply = jest.fn().mockResolvedValue(undefined);
    const sweep = jest.fn().mockResolvedValue(0);
    const processor = new ChainSyncProcessor(
      { apply } as unknown as ApplyChainSyncService,
      { sweep } as unknown as ChainSyncSweeper,
    );
    return { apply, sweep, processor };
  }

  function bullJob(
    name: string,
    attemptsMade: number,
    attempts: number | undefined,
  ) {
    return {
      id: 'bull_1',
      name,
      data: { syncJobId: 'sync_1' },
      attemptsMade,
      opts: { attempts },
    } as unknown as Job<ChainSyncJobPayload>;
  }

  it.each([
    [0, 5, false],
    [3, 5, false],
    [4, 5, true],
    [0, undefined, true],
  ])(
    'after %i failed attempts of %p, finalAttempt is %p',
    async (attemptsMade, attempts, finalAttempt) => {
      const { apply, processor } = setup();
      await processor.process(bullJob('apply', attemptsMade, attempts));
      expect(apply).toHaveBeenCalledWith('sync_1', { finalAttempt });
    },
  );

  it('runs the sweep for the scheduled sweep job', async () => {
    const { apply, sweep, processor } = setup();
    await processor.process(bullJob('sweep', 0, undefined));
    expect(sweep).toHaveBeenCalledTimes(1);
    expect(apply).not.toHaveBeenCalled();
  });
});
