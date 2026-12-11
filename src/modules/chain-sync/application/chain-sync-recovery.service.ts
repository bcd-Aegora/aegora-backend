import { Inject, Injectable, Logger } from '@nestjs/common';
import { AppError } from '../../../app/errors/app-error';
import { ErrorCodes } from '../../../app/errors/error-codes';
import {
  WORKSPACE_ACCESS,
  type WorkspaceAccess,
} from '../../identity/ports/workspace-access.port';
import { WorkspacePermissions } from '../../identity/workspace-permissions';
import {
  CHAIN_SYNC_DISPATCHER,
  type ChainSyncDispatcher,
} from '../ports/chain-sync-dispatcher.port';
import {
  CHAIN_SYNC_JOB_STORE,
  type ChainSyncJobStore,
  type ChainSyncStoredJob,
} from '../ports/chain-sync-job.store';
import { STALE_AFTER_MS } from './chain-sync-sweeper';

const LIST_LIMIT = 200;

/**
 * Lets OWNER and ADMIN members see Registry sync jobs that need a person, and
 * retry one once the cause is fixed (ADR-0017 §9). Retrying is always safe:
 * the job re-reads current Postgres state and Registry writes are idempotent.
 */
@Injectable()
export class ChainSyncRecoveryService {
  private readonly logger = new Logger(ChainSyncRecoveryService.name);

  constructor(
    @Inject(CHAIN_SYNC_JOB_STORE) private readonly jobs: ChainSyncJobStore,
    @Inject(CHAIN_SYNC_DISPATCHER)
    private readonly dispatcher: ChainSyncDispatcher,
    @Inject(WORKSPACE_ACCESS) private readonly access: WorkspaceAccess,
  ) {}

  /** FAILED jobs, and PENDING or PROCESSING jobs stuck past the stale window. Newest first. */
  async listNeedingAttention(
    workspaceId: string,
    userSubject: string,
    now: Date = new Date(),
  ): Promise<ChainSyncStoredJob[]> {
    await this.access.assertCan(
      userSubject,
      workspaceId,
      WorkspacePermissions.CHAIN_SYNC_MANAGE,
    );
    return this.jobs.listNeedingAttention({
      workspaceId,
      staleBefore: staleBefore(now),
      limit: LIST_LIMIT,
    });
  }

  async retry(
    workspaceId: string,
    userSubject: string,
    jobId: string,
    now: Date = new Date(),
  ): Promise<ChainSyncStoredJob> {
    await this.access.assertCan(
      userSubject,
      workspaceId,
      WorkspacePermissions.CHAIN_SYNC_MANAGE,
    );
    const job = await this.jobs.findById(jobId);
    // Another workspace's job reads as not found.
    if (!job || job.workspaceId !== workspaceId) {
      throw new AppError(
        ErrorCodes.CHAIN_SYNC_JOB_NOT_FOUND,
        'Chain sync job not found',
        404,
      );
    }

    const stuck =
      (job.status === 'PENDING' || job.status === 'PROCESSING') &&
      job.updatedAt < staleBefore(now);
    if (job.status === 'FAILED') {
      if (!(await this.jobs.requeue(job.id))) {
        throw notRetryable('it changed state; reload and try again');
      }
    } else if (!stuck) {
      throw notRetryable(
        job.status === 'PENDING' || job.status === 'PROCESSING'
          ? 'it is still in progress'
          : `it is ${job.status}`,
      );
    }

    if (!(await this.dispatcher.dispatch(job.id, { again: true }))) {
      throw new AppError(
        ErrorCodes.CHAIN_SYNC_PENDING,
        'The job is queued for retry, but the worker queue is unavailable; the sweeper will dispatch it',
        503,
      );
    }
    await this.jobs.touchPending(job.id);
    this.logger.log(
      `Chain sync ${job.id} (${job.operation} ${job.entityId}) retried by ${userSubject}`,
    );
    return (await this.jobs.findById(job.id)) ?? job;
  }
}

function staleBefore(now: Date): Date {
  return new Date(now.getTime() - STALE_AFTER_MS);
}

function notRetryable(why: string): AppError {
  return new AppError(
    ErrorCodes.CHAIN_SYNC_JOB_NOT_RETRYABLE,
    `This chain sync job cannot be retried: ${why}`,
    409,
  );
}
