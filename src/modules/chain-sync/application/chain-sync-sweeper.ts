import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  CHAIN_SYNC_DISPATCHER,
  type ChainSyncDispatcher,
} from '../ports/chain-sync-dispatcher.port';
import {
  CHAIN_SYNC_JOB_STORE,
  type ChainSyncJobStore,
} from '../ports/chain-sync-job.store';

/** A PENDING job untouched this long has lost its queue entry. */
export const STALE_AFTER_MS = 5 * 60 * 1000;
const SWEEP_BATCH = 100;

/**
 * Re-dispatches PENDING jobs whose queue entry was lost, e.g. a crash between
 * the database write and the enqueue, or Redis being down at the time
 * (ADR-0011 open item, ADR-0017 §9). Applying a job twice is safe: claims are
 * atomic and Registry writes are idempotent.
 */
@Injectable()
export class ChainSyncSweeper {
  private readonly logger = new Logger(ChainSyncSweeper.name);

  constructor(
    @Inject(CHAIN_SYNC_JOB_STORE) private readonly jobs: ChainSyncJobStore,
    @Inject(CHAIN_SYNC_DISPATCHER)
    private readonly dispatcher: ChainSyncDispatcher,
  ) {}

  async sweep(now: Date): Promise<number> {
    const stale = await this.jobs.findStalePending(
      new Date(now.getTime() - STALE_AFTER_MS),
      SWEEP_BATCH,
    );
    let dispatched = 0;
    for (const job of stale) {
      if (await this.dispatcher.dispatch(job.id, { again: true })) {
        await this.jobs.touchPending(job.id);
        dispatched += 1;
      }
    }
    if (stale.length > 0) {
      this.logger.warn(
        `Re-dispatched ${dispatched} of ${stale.length} stale chain-sync jobs`,
      );
    }
    return dispatched;
  }
}
