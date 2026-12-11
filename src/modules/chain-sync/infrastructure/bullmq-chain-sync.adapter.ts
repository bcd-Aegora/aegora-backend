import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { Queue } from 'bullmq';
import { CHAIN_SYNC_QUEUE } from '../chain-sync.constants';
import {
  CHAIN_SYNC_JOB_STORE,
  type ChainSyncJobStore,
} from '../ports/chain-sync-job.store';
import type {
  ChainSyncJobRecord,
  ChainSyncPort,
  EnqueuePublishPolicyInput,
  EnqueueRegisterAgentInput,
  EnqueueRegisterProviderInput,
  EnqueueSetAgentStatusInput,
  EnqueueSetProviderStatusInput,
  EnqueueSetWorkspaceApproversInput,
} from '../ports/chain-sync.port';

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
      entityType: 'AGENT',
      entityId: input.agentId,
      operation: 'REGISTER_AGENT',
      payload: {},
    });
    await this.dispatch(job.id);
    return toRecord(job);
  }

  async enqueueSetAgentStatus(
    input: EnqueueSetAgentStatusInput,
  ): Promise<ChainSyncJobRecord> {
    const job = await this.jobs.create({
      workspaceId: input.workspaceId,
      entityType: 'AGENT',
      entityId: input.agentId,
      operation: 'SET_AGENT_STATUS',
      payload: { status: input.status },
      supersedeSameOperation: true,
    });
    await this.dispatch(job.id);
    return toRecord(job);
  }

  async enqueuePublishPolicy(
    input: EnqueuePublishPolicyInput,
  ): Promise<ChainSyncJobRecord> {
    const job = await this.jobs.create({
      workspaceId: input.workspaceId,
      entityType: 'POLICY',
      entityId: input.agentId,
      operation: 'PUBLISH_POLICY',
      payload: { policyId: input.policyId },
      supersedeSameOperation: true,
    });
    await this.dispatch(job.id);
    return toRecord(job);
  }

  async enqueueRegisterProvider(
    input: EnqueueRegisterProviderInput,
  ): Promise<ChainSyncJobRecord> {
    const job = await this.jobs.create({
      workspaceId: input.workspaceId,
      entityType: 'PROVIDER',
      entityId: input.providerKey,
      operation: 'REGISTER_PROVIDER',
      payload: { serviceId: input.serviceId },
    });
    await this.dispatch(job.id);
    return toRecord(job);
  }

  async enqueueSetProviderStatus(
    input: EnqueueSetProviderStatusInput,
  ): Promise<ChainSyncJobRecord> {
    const job = await this.jobs.create({
      workspaceId: input.workspaceId,
      entityType: 'PROVIDER',
      entityId: input.providerKey,
      operation: 'SET_PROVIDER_STATUS',
      payload: { serviceId: input.serviceId },
      supersedeSameOperation: true,
    });
    await this.dispatch(job.id);
    return toRecord(job);
  }

  async enqueueSetWorkspaceApprovers(
    input: EnqueueSetWorkspaceApproversInput,
  ): Promise<ChainSyncJobRecord> {
    const job = await this.jobs.create({
      workspaceId: input.workspaceId,
      entityType: 'WORKSPACE',
      entityId: input.workspaceId,
      operation: 'SET_WORKSPACE_APPROVERS',
      payload: {},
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
  operation: ChainSyncJobRecord['operation'];
  status: ChainSyncJobRecord['status'];
}): ChainSyncJobRecord {
  return {
    id: job.id,
    workspaceId: job.workspaceId,
    entityId: job.entityId,
    operation: job.operation,
    status: job.status,
  };
}
