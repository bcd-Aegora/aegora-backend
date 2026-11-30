import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type {
  ChainSyncJobRecord,
  ChainSyncPort,
  EnqueueRegisterAgentInput,
  EnqueueSetAgentStatusInput,
} from '../ports/chain-sync.port';

/** Test double that records enqueue calls without touching the chain. */
@Injectable()
export class RecordingChainSyncAdapter implements ChainSyncPort {
  readonly registerCalls: EnqueueRegisterAgentInput[] = [];
  readonly statusCalls: EnqueueSetAgentStatusInput[] = [];

  clear(): void {
    this.registerCalls.length = 0;
    this.statusCalls.length = 0;
  }

  async enqueueRegisterAgent(
    input: EnqueueRegisterAgentInput,
  ): Promise<ChainSyncJobRecord> {
    this.registerCalls.push(input);
    return {
      id: randomUUID(),
      workspaceId: input.workspaceId,
      entityId: input.agentId,
      operation: 'REGISTER_AGENT',
      status: 'PENDING',
    };
  }

  async enqueueSetAgentStatus(
    input: EnqueueSetAgentStatusInput,
  ): Promise<ChainSyncJobRecord> {
    this.statusCalls.push(input);
    return {
      id: randomUUID(),
      workspaceId: input.workspaceId,
      entityId: input.agentId,
      operation: 'SET_AGENT_STATUS',
      status: 'PENDING',
    };
  }
}
