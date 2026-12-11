import type {
  OnChainAgentStatus,
  VaultAssetBalance,
} from '../ports/agent-vault.reader';

export type VaultIssueSeverity = 'critical' | 'warning';

export type VaultIssue = {
  severity: VaultIssueSeverity;
  code: string;
  /** The asset it concerns, or null for the whole vault. */
  asset: string | null;
  title: string;
  action: string;
};

export type VaultPolicyLimits = {
  dailyBudgetBaseUnits: string;
  perTransactionMaxBaseUnits: string;
};

export type AssessedVaultAsset = VaultAssetBalance & {
  /** Daily limit minus spent today, never below zero. */
  remainingTodayBaseUnits: string;
  /** What one payment can move on chain right now: min(balance, remaining today). */
  spendableNowBaseUnits: string;
};

export type VaultAssessment = {
  assets: AssessedVaultAsset[];
  issues: VaultIssue[];
  /** When today's on-chain spend counter resets (the vault counts by UTC day). */
  dailyResetAt: Date;
};

const min = (a: bigint, b: bigint) => (a < b ? a : b);

/**
 * Explains whether an agent's vault can actually pay, given its policy. Pure: the
 * same input gives the same answer, so every rule is tested without a chain.
 *
 * This is advisory. It never changes a policy decision: preflight stays the only
 * place a payment is allowed, and the vault itself enforces its limits on chain.
 */
export function assessAgentVault(input: {
  agentStatus: OnChainAgentStatus;
  revokedLocally: boolean;
  vaultPaused: boolean;
  assets: VaultAssetBalance[];
  policy: VaultPolicyLimits | null;
  now: Date;
}): VaultAssessment {
  const issues: VaultIssue[] = [];
  const whole = (
    code: string,
    severity: VaultIssueSeverity,
    title: string,
    action: string,
  ) => issues.push({ severity, code, asset: null, title, action });

  if (input.vaultPaused) {
    whole(
      'VAULT_PAUSED',
      'critical',
      'The spend vault is paused',
      'No agent can pay until governance unpauses AegoraSpendVault.',
    );
  }
  if (input.agentStatus === 'NONE') {
    whole(
      'AGENT_NOT_ON_CHAIN',
      'critical',
      'This agent is not registered on chain yet',
      'Its registration is waiting in on-chain sync. Check System status for failed or stuck sync jobs.',
    );
  } else if (input.agentStatus === 'REVOKED' || input.revokedLocally) {
    whole(
      'AGENT_REVOKED_ON_CHAIN',
      'critical',
      'This agent is revoked on chain',
      'A revoked agent can never pay. Register a new agent instead.',
    );
  } else if (input.agentStatus === 'PAUSED') {
    whole(
      'AGENT_PAUSED_ON_CHAIN',
      'warning',
      'This agent is paused on chain',
      'Resume the agent to let it pay again.',
    );
  }
  if (input.policy === null) {
    whole(
      'NO_ACTIVE_POLICY',
      'warning',
      'This agent has no active budget',
      'Publish a budget: until then every payment is blocked, and automatic funding has nothing to fund to.',
    );
  }

  const perTxMax = input.policy
    ? BigInt(input.policy.perTransactionMaxBaseUnits)
    : null;
  const dailyBudget = input.policy
    ? BigInt(input.policy.dailyBudgetBaseUnits)
    : null;

  const assets = input.assets.map((asset): AssessedVaultAsset => {
    const balance = BigInt(asset.balanceBaseUnits);
    const limit = BigInt(asset.dailyLimitBaseUnits);
    const spent = BigInt(asset.spentTodayBaseUnits);
    const remaining = limit > spent ? limit - spent : 0n;
    const spendable = min(balance, remaining);
    const add = (
      code: string,
      severity: VaultIssueSeverity,
      title: string,
      action: string,
    ) => issues.push({ severity, code, asset: asset.symbol, title, action });

    if (balance === 0n) {
      add(
        'VAULT_EMPTY',
        'critical',
        `The vault holds no ${asset.symbol} for this agent`,
        'Every payment will fail on chain. Automatic funding tops it up after the next budget sync; otherwise fund it with the chain:v2-fund-agent script.',
      );
    }
    if (limit === 0n && (dailyBudget === null || dailyBudget > 0n)) {
      add(
        'DAILY_LIMIT_ZERO',
        'critical',
        `The on-chain daily limit for ${asset.symbol} is 0`,
        'The vault refuses every payment. The budget sync sets this limit: check System status for a failed sync.',
      );
    } else if (dailyBudget !== null && limit !== dailyBudget) {
      add(
        'DAILY_LIMIT_MISMATCH',
        'warning',
        `The on-chain daily limit for ${asset.symbol} differs from the budget`,
        'The vault enforces its own limit, so payments the budget allows may still fail, or the reverse. Re-publish the budget to resync.',
      );
    }
    if (limit > 0n && remaining === 0n) {
      add(
        'DAILY_LIMIT_USED',
        'warning',
        `Today's on-chain limit for ${asset.symbol} is used up`,
        'Payments fail until the limit resets at 00:00 UTC.',
      );
    }
    if (balance > 0n && perTxMax !== null && balance < perTxMax) {
      add(
        'BALANCE_BELOW_PER_PAYMENT_MAX',
        'warning',
        `The vault holds less ${asset.symbol} than one maximum payment`,
        'A payment up to the per-payment maximum can still be allowed by the budget and then fail on chain for lack of funds.',
      );
    }
    return {
      ...asset,
      remainingTodayBaseUnits: remaining.toString(),
      spendableNowBaseUnits: spendable.toString(),
    };
  });

  issues.sort((a, b) =>
    a.severity === b.severity ? 0 : a.severity === 'critical' ? -1 : 1,
  );
  const reset = new Date(input.now);
  reset.setUTCHours(24, 0, 0, 0);
  return { assets, issues, dailyResetAt: reset };
}
