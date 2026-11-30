import type { AgentStatus } from '../../agents/domain/agent-status';

export const GOVERNANCE_STATE_PORT = Symbol('GOVERNANCE_STATE_PORT');

/** What governs an agent right now, as opposed to when preflight ran. */
export type GovernanceState = {
  agentStatus: AgentStatus;
  /** Null when the agent has no active policy. */
  activePolicy: {
    version: number;
    policyHash: string;
    activeFrom: Date | null;
    expiresAt: Date | null;
  } | null;
  incidentActive: boolean;
  /** Same trust source preflight uses. */
  providerVerified: boolean;
};

export type GovernanceStatePort = {
  read(input: {
    workspaceId: string;
    userSubject: string;
    agentId: string;
    providerId: string;
  }): Promise<GovernanceState>;
};
