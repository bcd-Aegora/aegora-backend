export const AGENT_STATUS_READER = Symbol('AGENT_STATUS_READER');

export type AgentLifecycleStatus = 'ACTIVE' | 'PAUSED' | 'REVOKED';

/**
 * Reads the authoritative Postgres agent status for Registry sync.
 * Kept in chain-sync so ApplyChainSyncService does not import AgentsModule
 * (AgentsModule already imports ChainSyncModule).
 */
export type AgentStatusReader = {
  getStatus(agentId: string): Promise<AgentLifecycleStatus | null>;
};
