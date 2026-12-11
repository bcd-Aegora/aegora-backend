import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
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

/** Test double that records enqueue calls without touching the chain. */
@Injectable()
export class RecordingChainSyncAdapter implements ChainSyncPort {
  readonly registerCalls: EnqueueRegisterAgentInput[] = [];
  readonly statusCalls: EnqueueSetAgentStatusInput[] = [];
  readonly publishPolicyCalls: EnqueuePublishPolicyInput[] = [];
  readonly registerProviderCalls: EnqueueRegisterProviderInput[] = [];
  readonly providerStatusCalls: EnqueueSetProviderStatusInput[] = [];
  readonly workspaceApproverCalls: EnqueueSetWorkspaceApproverInput[] = [];
  readonly approvalThresholdCalls: EnqueueSetApprovalThresholdInput[] = [];

  clear(): void {
    this.registerCalls.length = 0;
    this.statusCalls.length = 0;
    this.publishPolicyCalls.length = 0;
    this.registerProviderCalls.length = 0;
    this.providerStatusCalls.length = 0;
    this.workspaceApproverCalls.length = 0;
    this.approvalThresholdCalls.length = 0;
  }

  async enqueueRegisterAgent(
    input: EnqueueRegisterAgentInput,
  ): Promise<ChainSyncJobRecord> {
    this.registerCalls.push(input);
    return pending('REGISTER_AGENT', input.workspaceId, input.agentId);
  }

  async enqueueSetAgentStatus(
    input: EnqueueSetAgentStatusInput,
  ): Promise<ChainSyncJobRecord> {
    this.statusCalls.push(input);
    return pending('SET_AGENT_STATUS', input.workspaceId, input.agentId);
  }

  async enqueuePublishPolicy(
    input: EnqueuePublishPolicyInput,
  ): Promise<ChainSyncJobRecord> {
    this.publishPolicyCalls.push(input);
    return pending('PUBLISH_POLICY', input.workspaceId, input.agentId);
  }

  async enqueueRegisterProvider(
    input: EnqueueRegisterProviderInput,
  ): Promise<ChainSyncJobRecord> {
    this.registerProviderCalls.push(input);
    return pending('REGISTER_PROVIDER', input.workspaceId, input.providerKey);
  }

  async enqueueSetProviderStatus(
    input: EnqueueSetProviderStatusInput,
  ): Promise<ChainSyncJobRecord> {
    this.providerStatusCalls.push(input);
    return pending('SET_PROVIDER_STATUS', input.workspaceId, input.providerKey);
  }

  async enqueueSetWorkspaceApprover(
    input: EnqueueSetWorkspaceApproverInput,
  ): Promise<ChainSyncJobRecord> {
    this.workspaceApproverCalls.push(input);
    return pending(
      'SET_WORKSPACE_APPROVER',
      input.workspaceId,
      input.approverAddress,
    );
  }

  async enqueueSetApprovalThreshold(
    input: EnqueueSetApprovalThresholdInput,
  ): Promise<ChainSyncJobRecord> {
    this.approvalThresholdCalls.push(input);
    return pending(
      'SET_APPROVAL_THRESHOLD',
      input.workspaceId,
      input.workspaceId,
    );
  }
}

function pending(
  operation: ChainSyncJobRecord['operation'],
  workspaceId: string,
  entityId: string,
): ChainSyncJobRecord {
  return {
    id: randomUUID(),
    workspaceId,
    entityId,
    operation,
    status: 'PENDING',
  };
}
