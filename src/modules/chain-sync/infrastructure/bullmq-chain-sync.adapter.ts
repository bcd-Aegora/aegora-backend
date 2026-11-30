import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { Queue } from 'bullmq';
import {
  CHAIN_SYNC_JOB_STORE,
  type ChainSyncJobStore,
} from '../ports/chain-sync-job.store';
import type {
  ChainSyncJobRecord,
  ChainSyncPort,
  EnqueueRegisterAgentInput,
  EnqueueSetAgentStatusInput,
} from '../ports/chain-sync.port';
import { CHAIN_SYNC_QUEUE } from '../chain-sync.constants';

@Injectable()
export class BullmqChainSyncAdapter implements ChainSyncPort {
  private readonly logger = new Logger(BullmqChainSyncAdapter.name);

  constructor(
    @Inject(CHAIN_SYNC_JOB_STORE) private readonly jobs: ChainSyncJobStore,
    @InjectQueue(CHAIN_SYNC_QUEUE) private readonly queue: Queue,
  ) {}

  async enqueueRegisterAgent(
    input: EnqueueRegisterAgentInput,
  ): Promise<ChainSyncJobRecord> {
    const job = await this.jobs.create({
      workspaceId: input.workspaceId,
      entityId: input.agentId,
      operation: 'REGISTER_AGENT',
      payload: {},
      supersedeSameOperation: false,
    });
    await this.dispatch(job.id);
    return toRecord(job);
  }

  async enqueueSetAgentStatus(
    input: EnqueueSetAgentStatusInput,
  ): Promise<ChainSyncJobRecord> {
    const job = await this.jobs.create({
      workspaceId: input.workspaceId,
      entityId: input.agentId,
      operation: 'SET_AGENT_STATUS',
      payload: { status: input.status },
      supersedeSameOperation: true,
    });
    await this.dispatch(job.id);
    return toRecord(job);
  }

  private async dispatch(syncJobId: string): Promise<void> {
    try {
      await this.queue.add(
        'apply',
        { syncJobId },
        {
          jobId: syncJobId,
          removeOnComplete: 100,
          removeOnFail: 200,
          attempts: 5,
          backoff: { type: 'exponential', delay: 2_000 },
        },
      );
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'queue dispatch failed';
      this.logger.warn(
        `Chain sync job ${syncJobId} stored but queue dispatch failed: ${message}`,
      );
    }
  }
}

function toRecord(job: {
  id: string;
  workspaceId: string;
  entityId: string;
  operation: 'REGISTER_AGENT' | 'SET_AGENT_STATUS';
  status:
    | 'PENDING'
    | 'PROCESSING'
    | 'SUCCEEDED'
    | 'FAILED'
    | 'SUPERSEDED'
    | 'SKIPPED';
}): ChainSyncJobRecord {
  return {
    id: job.id,
    workspaceId: job.workspaceId,
    entityId: job.entityId,
    operation: job.operation,
    status: job.status,
  };
}
