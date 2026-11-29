import type { AgentStatus } from './agent-status';
import type { WalletCustody } from './wallet-custody';

export type AgentRecord = {
  id: string;
  workspaceId: string;
  name: string;
  status: AgentStatus;
  walletLabel: string | null;
  walletAddress: string | null;
  walletProvider: string | null;
  walletCustody: WalletCustody | null;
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
  walletAddress?: string;
  walletProvider?: string;
  walletCustody?: WalletCustody;
  network?: string;
};

export type UpdateAgentInput = {
  name?: string;
  walletLabel?: string | null;
  walletAddress?: string | null;
  walletProvider?: string | null;
  walletCustody?: WalletCustody | null;
  network?: string | null;
};
