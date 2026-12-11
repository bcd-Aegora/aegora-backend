import { InjectQueue } from '@nestjs/bullmq';
import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { Queue } from 'bullmq';
import { CHAIN_SYNC_QUEUE } from '../chain-sync.constants';

export const SWEEP_JOB_NAME = 'sweep';
const SWEEP_EVERY_MS = 60_000;

/**
 * Registers the sweep as a BullMQ job scheduler: Redis keeps one schedule
 * however many API instances run, and the chain-sync worker runs it.
 */
@Injectable()
export class ChainSyncSweepScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(ChainSyncSweepScheduler.name);

  constructor(@InjectQueue(CHAIN_SYNC_QUEUE) private readonly queue: Queue) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      await this.queue.upsertJobScheduler(
        'chain-sync-sweep',
        { every: SWEEP_EVERY_MS },
        {
          name: SWEEP_JOB_NAME,
          data: {},
          opts: { removeOnComplete: 10, removeOnFail: 50 },
        },
      );
    } catch (error) {
      // Sync still works without it; only lost dispatches wait for a manual retry.
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Chain-sync sweep schedule not registered: ${message}`);
    }
  }
}
