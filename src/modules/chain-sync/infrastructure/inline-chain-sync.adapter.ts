import { Inject, Injectable } from '@nestjs/common';
import { ApplyChainSyncService } from '../application/apply-chain-sync.service';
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

/** Stores the outbox row and applies it in-process (unit tests / no Redis worker). */
@Injectable()
export class InlineChainSyncAdapter implements ChainSyncPort {
  constructor(
    @Inject(CHAIN_SYNC_JOB_STORE) private readonly jobs: ChainSyncJobStore,
    private readonly applier: ApplyChainSyncService,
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
    await this.applier.apply(job.id);
    return this.toRecord(job.id, job);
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
    await this.applier.apply(job.id);
    return this.toRecord(job.id, job);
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
    await this.applier.apply(job.id);
    return this.toRecord(job.id, job);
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
    await this.applier.apply(job.id);
    return this.toRecord(job.id, job);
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
    await this.applier.apply(job.id);
    return this.toRecord(job.id, job);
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
    await this.applier.apply(job.id);
    return this.toRecord(job.id, job);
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
    await this.applier.apply(job.id);
    return this.toRecord(job.id, job);
  }

  private async toRecord(
    id: string,
    fallback: {
      workspaceId: string;
      entityId: string;
      operation: ChainSyncJobRecord['operation'];
      status: ChainSyncJobRecord['status'];
    },
  ): Promise<ChainSyncJobRecord> {
    const latest = await this.jobs.findById(id);
    const source = latest ?? fallback;
    return {
      id,
      workspaceId: source.workspaceId,
      entityId: source.entityId,
      operation: source.operation,
      status: source.status,
    };
  }
}
