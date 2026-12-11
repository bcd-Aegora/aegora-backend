export const VAULT_FUNDER = Symbol('VAULT_FUNDER');

/**
 * Optional automatic vault funding (testnets only). When enabled, every
 * policy sync sets the agent's AegoraSpendVault daily limit to the policy's
 * daily budget and tops its balance up to that budget, capped per agent.
 */
export type VaultFunder = {
  /** Whether a Fund Manager key is configured. */
  readonly enabled: boolean;
  /** Throws when the vault cannot be funded; the sync job then retries. */
  topUp(input: {
    agentId: string;
    asset: string;
    dailyBudgetBaseUnits: bigint;
  }): Promise<{ txHash: string | null }>;
};
