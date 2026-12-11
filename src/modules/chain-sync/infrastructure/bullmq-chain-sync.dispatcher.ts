import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { Queue } from 'bullmq';
import { CHAIN_SYNC_QUEUE } from '../chain-sync.constants';
import type { ChainSyncDispatcher } from '../ports/chain-sync-dispatcher.port';

@Injectable()
export class BullmqChainSyncDispatcher implements ChainSyncDispatcher {
  private readonly logger = new Logger(BullmqChainSyncDispatcher.name);

  constructor(@InjectQueue(CHAIN_SYNC_QUEUE) private readonly queue: Queue) {}

  async dispatch(
    syncJobId: string,
    options: { again?: boolean } = {},
  ): Promise<boolean> {
    try {
      await this.queue.add(
        'apply',
        { syncJobId },
        {
          // BullMQ ignores an add whose id it still holds, so a repeat
          // dispatch needs its own id (BullMQ ids may not contain ':').
          jobId: options.again ? `${syncJobId}-r${Date.now()}` : syncJobId,
          removeOnComplete: 100,
          removeOnFail: 200,
          attempts: 5,
          backoff: { type: 'exponential', delay: 2_000 },
        },
      );
      return true;
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'queue dispatch failed';
      this.logger.warn(
        `Chain sync job ${syncJobId} stored but queue dispatch failed: ${message}`,
      );
      return false;
    }
  }
}
