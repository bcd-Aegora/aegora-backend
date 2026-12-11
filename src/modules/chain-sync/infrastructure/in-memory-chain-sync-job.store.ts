import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type {
  ChainSyncJobStore,
  ChainSyncStoredJob,
  CreateChainSyncJobInput,
  FindLatestChainSyncJobInput,
} from '../ports/chain-sync-job.store';

@Injectable()
export class InMemoryChainSyncJobStore implements ChainSyncJobStore {
  private readonly jobs = new Map<string, ChainSyncStoredJob>();
  /** Test seam: the clock that stamps createdAt / updatedAt. */
  now: () => Date = () => new Date();

  clear(): void {
    this.jobs.clear();
  }

  list(): ChainSyncStoredJob[] {
    return [...this.jobs.values()].map(copy);
  }

  async create(input: CreateChainSyncJobInput): Promise<ChainSyncStoredJob> {
    if (input.supersedeSameOperation) {
      for (const job of this.jobs.values()) {
        if (
          job.workspaceId === input.workspaceId &&
          job.entityType === input.entityType &&
          job.entityId === input.entityId &&
          job.operation === input.operation &&
          (job.status === 'PENDING' ||
            job.status === 'FAILED' ||
            job.status === 'PROCESSING')
        ) {
          this.update(job, {
            status: 'SUPERSEDED',
            lastError: 'Superseded by a newer lifecycle write',
          });
        }
      }
    }

    const at = this.now();
    const stored: ChainSyncStoredJob = {
      id: randomUUID(),
      workspaceId: input.workspaceId,
      entityType: input.entityType,
      entityId: input.entityId,
      operation: input.operation,
      payload: { ...input.payload },
      status: 'PENDING',
      attemptCount: 0,
      lastError: null,
      txHash: null,
      createdAt: at,
      updatedAt: at,
    };
    this.jobs.set(stored.id, stored);
    return copy(stored);
  }

  async findById(id: string): Promise<ChainSyncStoredJob | null> {
    const job = this.jobs.get(id);
    return job ? copy(job) : null;
  }

  async findLatest(
    input: FindLatestChainSyncJobInput,
  ): Promise<ChainSyncStoredJob | null> {
    // Map iteration follows insertion, which is creation order.
    let latest: ChainSyncStoredJob | null = null;
    for (const job of this.jobs.values()) {
      if (
        job.workspaceId === input.workspaceId &&
        job.entityType === input.entityType &&
        job.entityId === input.entityId &&
        job.operation === input.operation &&
        (input.statuses
          ? input.statuses.includes(job.status)
          : job.status !== 'SUPERSEDED')
      ) {
        latest = job;
      }
    }
    return latest ? copy(latest) : null;
  }

  async claimForProcessing(id: string): Promise<ChainSyncStoredJob | null> {
    const job = this.jobs.get(id);
    if (
      !job ||
      (job.status !== 'PENDING' &&
        job.status !== 'FAILED' &&
        job.status !== 'PROCESSING')
    ) {
      return null;
    }
    this.update(job, {
      status: 'PROCESSING',
      attemptCount: job.attemptCount + 1,
    });
    return copy(job);
  }

  async markSucceeded(id: string, txHash: string | null): Promise<void> {
    this.whileProcessing(id, { status: 'SUCCEEDED', txHash, lastError: null });
  }

  async markFailed(id: string, error: string): Promise<void> {
    this.whileProcessing(id, {
      status: 'FAILED',
      lastError: error.slice(0, 2000),
    });
  }

  async markRetrying(id: string, error: string): Promise<void> {
    this.whileProcessing(id, {
      status: 'PENDING',
      lastError: error.slice(0, 2000),
    });
  }

  async markSkipped(id: string, detail: string): Promise<void> {
    this.whileProcessing(id, {
      status: 'SKIPPED',
      lastError: detail.slice(0, 2000),
    });
  }

  async markSuperseded(id: string, detail: string): Promise<void> {
    this.whileProcessing(id, {
      status: 'SUPERSEDED',
      lastError: detail.slice(0, 2000),
    });
  }

  async requeue(id: string): Promise<boolean> {
    const job = this.jobs.get(id);
    if (!job || job.status !== 'FAILED') return false;
    this.update(job, { status: 'PENDING' });
    return true;
  }

  async touchPending(id: string): Promise<void> {
    const job = this.jobs.get(id);
    if (job?.status === 'PENDING') this.update(job, {});
  }

  async findStalePending(
    before: Date,
    limit: number,
  ): Promise<ChainSyncStoredJob[]> {
    return [...this.jobs.values()]
      .filter((job) => job.status === 'PENDING' && job.updatedAt < before)
      .sort((a, b) => a.updatedAt.getTime() - b.updatedAt.getTime())
      .slice(0, limit)
      .map(copy);
  }

  async listNeedingAttention(input: {
    workspaceId: string;
    staleBefore: Date;
    limit: number;
  }): Promise<ChainSyncStoredJob[]> {
    return [...this.jobs.values()]
      .filter(
        (job) =>
          job.workspaceId === input.workspaceId &&
          (job.status === 'FAILED' ||
            ((job.status === 'PENDING' || job.status === 'PROCESSING') &&
              job.updatedAt < input.staleBefore)),
      )
      .reverse()
      .slice(0, input.limit)
      .map(copy);
  }

  private whileProcessing(
    id: string,
    changes: Partial<ChainSyncStoredJob>,
  ): void {
    const job = this.jobs.get(id);
    if (!job || job.status !== 'PROCESSING') return;
    this.update(job, changes);
  }

  private update(
    job: ChainSyncStoredJob,
    changes: Partial<ChainSyncStoredJob>,
  ): void {
    Object.assign(job, changes, { updatedAt: this.now() });
  }
}

function copy(job: ChainSyncStoredJob): ChainSyncStoredJob {
  return { ...job, payload: { ...job.payload } };
}
