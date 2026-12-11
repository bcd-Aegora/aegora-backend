import { Inject, Injectable } from '@nestjs/common';
import {
  CHAIN_SYNC_DISPATCHER,
  type ChainSyncDispatcher,
} from '../ports/chain-sync-dispatcher.port';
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
  EnqueueSetApprovalThresholdInput,
  EnqueueSetProviderStatusInput,
  EnqueueSetWorkspaceApproverInput,
} from '../ports/chain-sync.port';

@Injectable()
export class BullmqChainSyncAdapter implements ChainSyncPort {
  constructor(
    @Inject(CHAIN_SYNC_JOB_STORE) private readonly jobs: ChainSyncJobStore,
    @Inject(CHAIN_SYNC_DISPATCHER)
    private readonly dispatcher: ChainSyncDispatcher,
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

  async enqueueSetWorkspaceApprover(
    input: EnqueueSetWorkspaceApproverInput,
  ): Promise<ChainSyncJobRecord> {
    const job = await this.jobs.create({
      workspaceId: input.workspaceId,
      entityType: 'APPROVER',
      entityId: input.approverAddress,
      operation: 'SET_WORKSPACE_APPROVER',
      payload: {
        userSubject: input.userSubject,
        approverAddress: input.approverAddress,
        intendedActive: input.intendedActive,
      },
      supersedeSameOperation: true,
    });
    await this.dispatch(job.id);
    return toRecord(job);
  }

  async enqueueSetApprovalThreshold(
    input: EnqueueSetApprovalThresholdInput,
  ): Promise<ChainSyncJobRecord> {
    const job = await this.jobs.create({
      workspaceId: input.workspaceId,
      entityType: 'WORKSPACE',
      entityId: input.workspaceId,
      operation: 'SET_APPROVAL_THRESHOLD',
      payload: {},
      supersedeSameOperation: true,
    });
    await this.dispatch(job.id);
    return toRecord(job);
  }

  private async dispatch(syncJobId: string): Promise<void> {
    await this.dispatcher.dispatch(syncJobId);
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
