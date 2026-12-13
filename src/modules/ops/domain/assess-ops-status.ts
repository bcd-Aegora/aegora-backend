import type { ReadinessCheck } from '../../health/readiness.service';
import type {
  OpsChainSyncSummary,
  OpsPaymentSummary,
  OpsWebhookSummary,
} from '../ports/ops-activity.reader';
import type {
  OpsChainSnapshot,
  OpsWalletRole,
} from '../ports/ops-chain-probe.port';

export type OpsSeverity = 'critical' | 'warning';
export type OpsOverall = 'ok' | 'warning' | 'critical';

export type OpsIssue = {
  severity: OpsSeverity;
  code: string;
  title: string;
  /** What to do about it. */
  action: string;
};

/** Below this a wallet can still send a few transactions on Base, but not for long. */
export const LOW_GAS_WEI = 2_000_000_000_000_000n; // 0.002 ETH
/** Base produces a block every ~2s; a head this old means the RPC is behind or stuck. */
export const STALE_BLOCK_SECONDS = 120;

const WALLET_LABEL: Record<OpsWalletRole, string> = {
  REGISTRAR: 'Registrar wallet',
  PAYMENT_AUTHORIZER: 'Payment authorizer wallet',
  SETTLEMENT_SIGNER: 'Settlement signer wallet',
  FUND_MANAGER: 'Fund Manager wallet',
};

const WALLET_STOPS: Record<OpsWalletRole, string> = {
  REGISTRAR: 'agent, policy and provider changes stop syncing on chain',
  PAYMENT_AUTHORIZER: 'no payment can be authorized',
  SETTLEMENT_SIGNER: 'no payment can be executed',
  FUND_MANAGER: 'agent vaults stop being topped up',
};

export type OpsAssessmentInput = {
  readiness: ReadinessCheck[];
  chain: OpsChainSnapshot;
  chainSync: OpsChainSyncSummary;
  payments: OpsPaymentSummary;
  webhooks: OpsWebhookSummary;
};

/**
 * Turns the raw status into the issues an operator should act on, worst first. Pure: the same
 * input always gives the same issues, so the rules are tested without a chain or a database.
 */
export function assessOpsStatus(input: OpsAssessmentInput): {
  overall: OpsOverall;
  issues: OpsIssue[];
} {
  const issues: OpsIssue[] = [];

  for (const check of input.readiness) {
    if (check.kind === 'required' && check.status === 'down') {
      issues.push({
        severity: 'critical',
        code: 'DEPENDENCY_DOWN',
        title: `${check.name} is down${check.detail ? `: ${check.detail}` : ''}`,
        action:
          'The API cannot record decisions or payments until it is back. Check the container and its connection settings.',
      });
    }
  }

  const chain = input.chain;
  if (chain.configured && !chain.reachable) {
    issues.push({
      severity: 'critical',
      code: 'RPC_UNREACHABLE',
      title: `The blockchain RPC is unreachable: ${chain.error}`,
      action:
        'Settlement and chain-sync are stopped. Check BLOCKCHAIN_RPC_URL and the RPC provider’s status and limits.',
    });
  }
  if (chain.configured && chain.reachable) {
    if (chain.blockAgeSeconds > STALE_BLOCK_SECONDS) {
      issues.push({
        severity: 'warning',
        code: 'CHAIN_HEAD_STALE',
        title: `The RPC’s latest block is ${chain.blockAgeSeconds}s old`,
        action:
          'The RPC may be lagging: payments can look stuck. Switch RPC provider if this persists.',
      });
    }
    for (const wallet of chain.wallets) {
      const wei = BigInt(wallet.nativeWei);
      const label = WALLET_LABEL[wallet.role];
      if (wei === 0n) {
        issues.push({
          severity: 'critical',
          code: 'WALLET_NO_GAS',
          title: `${label} has no ETH for gas`,
          action: `Send Base Sepolia ETH to ${wallet.address}: until then ${WALLET_STOPS[wallet.role]}.`,
        });
      } else if (wei < LOW_GAS_WEI) {
        issues.push({
          severity: 'warning',
          code: 'WALLET_LOW_GAS',
          title: `${label} is low on ETH for gas`,
          action: `Top up ${wallet.address} soon: when it runs out, ${WALLET_STOPS[wallet.role]}.`,
        });
      }
      if (wallet.role === 'FUND_MANAGER' && wallet.usdcBaseUnits !== null) {
        const usdc = BigInt(wallet.usdcBaseUnits);
        const cap =
          chain.autoFundCapBaseUnits === null
            ? null
            : BigInt(chain.autoFundCapBaseUnits);
        if (usdc === 0n) {
          issues.push({
            severity: 'critical',
            code: 'FUND_MANAGER_NO_USDC',
            title: 'The Fund Manager wallet has no USDC',
            action: `Send testnet USDC to ${wallet.address}: new and refilled agent vaults cannot be funded, so payments will fail on insufficient balance.`,
          });
        } else if (cap !== null && usdc < cap) {
          issues.push({
            severity: 'warning',
            code: 'FUND_MANAGER_LOW_USDC',
            title:
              'The Fund Manager wallet holds less USDC than one agent’s funding cap',
            action: `Send testnet USDC to ${wallet.address} so the next top-up can complete.`,
          });
        }
      }
    }
  }

  if (input.payments.uncertain.length > 0) {
    issues.push({
      severity: 'critical',
      code: 'PAYMENTS_UNCERTAIN',
      title: `${input.payments.uncertain.length} payment(s) have an unknown outcome`,
      action:
        'Do not pay them again. The API checks the chain every minute; if one stays here, reconcile it from Payments.',
    });
  }
  if (input.payments.stuckSubmitted > 0) {
    issues.push({
      severity: 'warning',
      code: 'PAYMENTS_STUCK',
      title: `${input.payments.stuckSubmitted} payment(s) have been submitted for over 5 minutes`,
      action:
        'Do not pay them again. Check the RPC and that the background worker is running.',
    });
  }
  if (input.webhooks.failed > 0) {
    issues.push({
      severity: 'warning',
      code: 'WEBHOOKS_FAILED',
      title: `${input.webhooks.failed} webhook delivery(ies) gave up in the last 24 hours`,
      action:
        'Open Developers, check the endpoint under Deliveries, then send them again.',
    });
  }
  if (input.chainSync.failed > 0) {
    issues.push({
      severity: 'warning',
      code: 'CHAIN_SYNC_FAILED',
      title: `${input.chainSync.failed} on-chain sync job(s) failed`,
      action:
        'Affected agents, policies or providers cannot settle until they sync. Fix the cause shown on each job, then retry it.',
    });
  }
  if (input.chainSync.stuck > 0) {
    issues.push({
      severity: 'warning',
      code: 'CHAIN_SYNC_STUCK',
      title: `${input.chainSync.stuck} on-chain sync job(s) have not moved for over 5 minutes`,
      action:
        'Check that the worker is running and the Registrar wallet has gas; the sweeper retries them.',
    });
  }
  if (input.payments.byStatus.FAILED > 0) {
    issues.push({
      severity: 'warning',
      code: 'PAYMENTS_FAILED',
      title: `${input.payments.byStatus.FAILED} payment(s) failed in the last 24 hours`,
      action:
        'Open Payments to see why. Common causes: the vault balance is below the amount, or the decision expired.',
    });
  }

  issues.sort((a, b) =>
    a.severity === b.severity ? 0 : a.severity === 'critical' ? -1 : 1,
  );
  const overall: OpsOverall = issues.some((i) => i.severity === 'critical')
    ? 'critical'
    : issues.length > 0
      ? 'warning'
      : 'ok';
  return { overall, issues };
}
