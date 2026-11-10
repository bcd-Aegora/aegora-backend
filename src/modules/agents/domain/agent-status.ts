export const AgentStatuses = {
  ACTIVE: 'ACTIVE',
  PAUSED: 'PAUSED',
  REVOKED: 'REVOKED',
} as const;

export type AgentStatus = (typeof AgentStatuses)[keyof typeof AgentStatuses];

const allowedTransitions: Record<AgentStatus, readonly AgentStatus[]> = {
  ACTIVE: [AgentStatuses.PAUSED, AgentStatuses.REVOKED],
  PAUSED: [AgentStatuses.ACTIVE, AgentStatuses.REVOKED],
  REVOKED: [],
};

export function canTransitionAgentStatus(
  from: AgentStatus,
  to: AgentStatus,
): boolean {
  return allowedTransitions[from].includes(to);
}
