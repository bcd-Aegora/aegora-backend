export const CHAIN_SYNC_PORT = Symbol('CHAIN_SYNC_PORT');

export type ChainSyncAgentStatus = 'ACTIVE' | 'PAUSED' | 'REVOKED';

export type ChainSyncOperation =
  | 'REGISTER_AGENT'
  | 'SET_AGENT_STATUS'
  | 'PUBLISH_POLICY'
  | 'REGISTER_PROVIDER'
  | 'SET_PROVIDER_STATUS'
  | 'SET_WORKSPACE_APPROVER'
  | 'SET_APPROVAL_THRESHOLD';

export type EnqueueRegisterAgentInput = {
  workspaceId: string;
  agentId: string;
};

export type EnqueueSetAgentStatusInput = {
  workspaceId: string;
  agentId: string;
  status: ChainSyncAgentStatus;
};

export type EnqueuePublishPolicyInput = {
  workspaceId: string;
  agentId: string;
  policyId: string;
};

export type EnqueueRegisterProviderInput = {
  workspaceId: string;
  /** Settlement provider key (= service externalKey today). */
  providerKey: string;
  serviceId: string;
};

export type EnqueueSetProviderStatusInput = {
  workspaceId: string;
  providerKey: string;
  serviceId: string;
};

export type EnqueueSetWorkspaceApproverInput = {
  workspaceId: string;
  userSubject: string;
  approverAddress: string;
  /** Hint for restriction alerting if the job fails; the applier always computes desired state from DB. */
  intendedActive: boolean;
};

export type EnqueueSetApprovalThresholdInput = {
  workspaceId: string;
};

export type ChainSyncJobRecord = {
  id: string;
  workspaceId: string;
  entityId: string;
  operation: ChainSyncOperation;
  status:
    | 'PENDING'
    | 'PROCESSING'
    | 'SUCCEEDED'
    | 'FAILED'
    | 'SUPERSEDED'
    | 'SKIPPED';
};

/**
 * Enqueues Registry lifecycle writes after Postgres changes (ADR-0011).
 * Callers must not wait for the chain; pause/revoke stay immediate off chain.
 */
export type ChainSyncPort = {
  enqueueRegisterAgent(
    input: EnqueueRegisterAgentInput,
  ): Promise<ChainSyncJobRecord>;
  enqueueSetAgentStatus(
    input: EnqueueSetAgentStatusInput,
  ): Promise<ChainSyncJobRecord>;
  enqueuePublishPolicy(
    input: EnqueuePublishPolicyInput,
  ): Promise<ChainSyncJobRecord>;
  enqueueRegisterProvider(
    input: EnqueueRegisterProviderInput,
  ): Promise<ChainSyncJobRecord>;
  enqueueSetProviderStatus(
    input: EnqueueSetProviderStatusInput,
  ): Promise<ChainSyncJobRecord>;
  enqueueSetWorkspaceApprover(
    input: EnqueueSetWorkspaceApproverInput,
  ): Promise<ChainSyncJobRecord>;
  enqueueSetApprovalThreshold(
    input: EnqueueSetApprovalThresholdInput,
  ): Promise<ChainSyncJobRecord>;
};
