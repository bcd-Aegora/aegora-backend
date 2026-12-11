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

  clear(): void {
    this.jobs.clear();
  }

  list(): ChainSyncStoredJob[] {
    return [...this.jobs.values()].map((job) => ({
      ...job,
      payload: { ...job.payload },
    }));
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
          job.status = 'SUPERSEDED';
          job.lastError = 'Superseded by a newer lifecycle write';
        }
      }
    }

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
    };
    this.jobs.set(stored.id, stored);
    return { ...stored, payload: { ...stored.payload } };
  }

  async findById(id: string): Promise<ChainSyncStoredJob | null> {
    const job = this.jobs.get(id);
    return job ? { ...job, payload: { ...job.payload } } : null;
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
    return latest ? { ...latest, payload: { ...latest.payload } } : null;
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
    job.status = 'PROCESSING';
    job.attemptCount += 1;
    return { ...job, payload: { ...job.payload } };
  }

  async markSucceeded(id: string, txHash: string | null): Promise<void> {
    const job = this.jobs.get(id);
    if (!job || job.status !== 'PROCESSING') return;
    job.status = 'SUCCEEDED';
    job.txHash = txHash;
    job.lastError = null;
  }

  async markFailed(id: string, error: string): Promise<void> {
    const job = this.jobs.get(id);
    if (!job || job.status !== 'PROCESSING') return;
    job.status = 'FAILED';
    job.lastError = error.slice(0, 2000);
  }

  async markRetrying(id: string, error: string): Promise<void> {
    const job = this.jobs.get(id);
    if (!job || job.status !== 'PROCESSING') return;
    job.status = 'PENDING';
    job.lastError = error.slice(0, 2000);
  }

  async markSkipped(id: string, detail: string): Promise<void> {
    const job = this.jobs.get(id);
    if (!job || job.status !== 'PROCESSING') return;
    job.status = 'SKIPPED';
    job.lastError = detail.slice(0, 2000);
  }
}
