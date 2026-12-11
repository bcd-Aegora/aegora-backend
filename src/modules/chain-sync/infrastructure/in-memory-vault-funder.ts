import type { VaultFunder } from '../ports/vault-funder.port';

/** Test double: records top-ups, and can be switched off or made to fail. */
export class InMemoryVaultFunder implements VaultFunder {
  enabled = true;
  failWith: Error | null = null;
  readonly topUps: Array<{
    agentId: string;
    asset: string;
    dailyBudgetBaseUnits: bigint;
  }> = [];

  topUp(input: {
    agentId: string;
    asset: string;
    dailyBudgetBaseUnits: bigint;
  }): Promise<{ txHash: string | null }> {
    if (this.failWith) return Promise.reject(this.failWith);
    this.topUps.push(input);
    return Promise.resolve({ txHash: `0xfund${this.topUps.length}` });
  }
}
