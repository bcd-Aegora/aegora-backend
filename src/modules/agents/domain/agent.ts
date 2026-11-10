import type { AgentStatus } from './agent-status';

export type AgentRecord = {
  id: string;
  workspaceId: string;
  name: string;
  status: AgentStatus;
  walletLabel: string | null;
  network: string | null;
  createdAt: Date;
  updatedAt: Date;
  pausedAt: Date | null;
  revokedAt: Date | null;
};

export type CreateAgentInput = {
  workspaceId: string;
  name: string;
  walletLabel?: string;
  network?: string;
};

export type UpdateAgentInput = {
  name?: string;
  walletLabel?: string | null;
  network?: string | null;
};
