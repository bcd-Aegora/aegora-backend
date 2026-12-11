export const AGENT_VAULT_READER = Symbol('AGENT_VAULT_READER');

export type OnChainAgentStatus = 'NONE' | 'ACTIVE' | 'PAUSED' | 'REVOKED';

export type VaultAssetBalance = {
  symbol: string;
  address: string;
  /** All amounts are integer base-unit strings. */
  balanceBaseUnits: string;
  dailyLimitBaseUnits: string;
  spentTodayBaseUnits: string;
};

export type AgentVaultSnapshot =
  | { configured: false; reason: string }
  | { configured: true; reachable: false; error: string }
  | {
      configured: true;
      reachable: true;
      chainId: number;
      vaultAddress: string;
      vaultPaused: boolean;
      agentStatus: OnChainAgentStatus;
      revokedLocally: boolean;
      assets: VaultAssetBalance[];
    };

/** Reads one agent's AegoraSpendVault state. Read-only: never sends a transaction. */
export interface AgentVaultReader {
  read(
    agentId: string,
    assetSymbols: string[] | null,
  ): Promise<AgentVaultSnapshot>;
}
