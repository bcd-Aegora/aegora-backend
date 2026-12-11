import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { ApplyChainSyncService } from '../application/apply-chain-sync.service';
import { ChainSyncSweeper } from '../application/chain-sync-sweeper';
import { CHAIN_SYNC_QUEUE } from '../chain-sync.constants';
import { SWEEP_JOB_NAME } from '../infrastructure/chain-sync-sweep.scheduler';

export type ChainSyncJobPayload = {
  syncJobId: string;
};

@Processor(CHAIN_SYNC_QUEUE)
export class ChainSyncProcessor extends WorkerHost {
  private readonly logger = new Logger(ChainSyncProcessor.name);

  constructor(
    private readonly applier: ApplyChainSyncService,
    private readonly sweeper: ChainSyncSweeper,
  ) {
    super();
  }

  async process(job: Job<ChainSyncJobPayload>): Promise<void> {
    if (job.name === SWEEP_JOB_NAME) {
      await this.sweeper.sweep(new Date());
      return;
    }
    const syncJobId = job.data.syncJobId;
    if (!syncJobId) {
      this.logger.warn(`Chain sync BullMQ job ${job.id} missing syncJobId`);
      return;
    }
    // BullMQ retries while attemptsMade + 1 < attempts.
    const finalAttempt = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
    await this.applier.apply(syncJobId, { finalAttempt });
  }
}
