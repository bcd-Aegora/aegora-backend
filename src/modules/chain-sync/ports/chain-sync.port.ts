export const CHAIN_SYNC_PORT = Symbol('CHAIN_SYNC_PORT');

export type ChainSyncAgentStatus = 'ACTIVE' | 'PAUSED' | 'REVOKED';

export type EnqueueRegisterAgentInput = {
  workspaceId: string;
  agentId: string;
};

export type EnqueueSetAgentStatusInput = {
  workspaceId: string;
  agentId: string;
  status: ChainSyncAgentStatus;
};

export type ChainSyncJobRecord = {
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
};
