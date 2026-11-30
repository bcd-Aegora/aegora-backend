import { Inject, Injectable } from '@nestjs/common';
import { ApplyChainSyncService } from '../application/apply-chain-sync.service';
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

/**
 * Stores the outbox row and applies it in-process (unit tests / no Redis worker).
 */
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
      entityId: input.agentId,
      operation: 'SET_AGENT_STATUS',
      payload: { status: input.status },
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
      operation: 'REGISTER_AGENT' | 'SET_AGENT_STATUS';
      status:
        | 'PENDING'
        | 'PROCESSING'
        | 'SUCCEEDED'
        | 'FAILED'
        | 'SUPERSEDED'
        | 'SKIPPED';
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
