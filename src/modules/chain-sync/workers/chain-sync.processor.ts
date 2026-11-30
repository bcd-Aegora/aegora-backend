import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { ApplyChainSyncService } from '../application/apply-chain-sync.service';
import { CHAIN_SYNC_QUEUE } from '../chain-sync.constants';

export type ChainSyncJobPayload = {
  syncJobId: string;
};

@Processor(CHAIN_SYNC_QUEUE)
export class ChainSyncProcessor extends WorkerHost {
  private readonly logger = new Logger(ChainSyncProcessor.name);

  constructor(private readonly applier: ApplyChainSyncService) {
    super();
  }

  async process(job: Job<ChainSyncJobPayload>): Promise<void> {
    const syncJobId = job.data.syncJobId;
    if (!syncJobId) {
      this.logger.warn(`Chain sync BullMQ job ${job.id} missing syncJobId`);
      return;
    }
    await this.applier.apply(syncJobId);
  }
}
