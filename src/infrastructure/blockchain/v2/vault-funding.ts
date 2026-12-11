import { Contract, ethers, type Provider, type Signer } from 'ethers';
import type { ProtocolV2Manifest } from '../v2-manifest';
import { REGISTRY_V2_ABI, SPEND_VAULT_V2_ABI } from './protocol-v2-abi';
import { toAgentBytes32 } from './v2-ids';

const TOKEN_ABI = [
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
  'function balanceOf(address account) view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function approve(address spender, uint256 amount) returns (bool)',
];

/** `IAegoraRegistry.EntityStatus`. */
const AGENT_STATUS = ['NONE', 'ACTIVE', 'PAUSED', 'REVOKED'] as const;
export type OnChainAgentStatus = (typeof AGENT_STATUS)[number];

/** Testnet guard against a mistyped amount: at most 100 whole tokens per deposit. */
export const MAX_DEPOSIT_WHOLE_TOKENS = 100n;

export type VaultFundingRequest = {
  /** Aegora agent id, as in the API (hashed to the on-chain id). */
  agentId: string;
  /** Token address; must be allowed by Registry governance. */
  asset: string;
  /** Base units to deposit; 0 for none. */
  deposit: bigint;
  /** Base units the agent may spend per UTC day; null leaves it unchanged. */
  dailyLimit: bigint | null;
};

/** Everything read from the chain before any write. */
export type VaultFundingState = {
  fundManager: string;
  vault: string;
  symbol: string;
  decimals: number;
  agentStatus: OnChainAgentStatus;
  revokedLocally: boolean;
  vaultPaused: boolean;
  assetAllowed: boolean;
  hasFundManagerRole: boolean;
  gasBalance: bigint;
  tokenBalance: bigint;
  allowance: bigint;
  agentBalance: bigint;
  dailyLimit: bigint;
  spentToday: bigint;
  depositCap: bigint;
  totalAccounted: bigint;
};

export type VaultFundingStep = 'approve' | 'deposit' | 'setDailyLimit';

/**
 * Operator tool behind `npm run chain:v2-fund-agent`: deposits tokens into one
 * agent's AegoraSpendVault balance and sets its daily limit, signed by a
 * FUND_MANAGER_ROLE wallet that holds the tokens. Read everything first
 * (`inspect`), refuse on any problem (`problems`), then write (`execute`).
 */
export class VaultFunding {
  private readonly vault: Contract;
  private readonly registry: Contract;

  constructor(
    private readonly provider: Provider,
    private readonly fundManager: Signer,
    manifest: ProtocolV2Manifest,
  ) {
    this.vault = new Contract(
      manifest.contracts.AegoraSpendVault,
      SPEND_VAULT_V2_ABI,
      fundManager,
    );
    this.registry = new Contract(
      manifest.contracts.AegoraRegistry,
      REGISTRY_V2_ABI,
      provider,
    );
  }

  fundManagerAddress(): Promise<string> {
    return this.fundManager.getAddress();
  }

  async hasFundManagerRole(): Promise<boolean> {
    return Boolean(
      await this.vault.hasRole(
        await this.vault.FUND_MANAGER_ROLE(),
        await this.fundManager.getAddress(),
      ),
    );
  }

  async inspect(agentId: string, asset: string): Promise<VaultFundingState> {
    const id = toAgentBytes32(agentId);
    const who = await this.fundManager.getAddress();
    const vault = await this.vault.getAddress();
    const token = new Contract(asset, TOKEN_ABI, this.provider);
    if ((await this.provider.getCode(asset)) === '0x') {
      throw new Error(`${asset} is not a contract on this chain`);
    }
    let symbol: string;
    let decimals: number;
    try {
      symbol = String(await token.symbol());
      decimals = Number(await token.decimals());
    } catch {
      throw new Error(`${asset} is not an ERC-20 token (symbol/decimals)`);
    }
    const agent = await this.registry.getAgent(id);
    const status = AGENT_STATUS[Number(agent.status)];
    if (!status) {
      throw new Error(`Unexpected on-chain agent status ${agent.status}`);
    }
    return {
      fundManager: who,
      vault,
      symbol,
      decimals,
      agentStatus: status,
      revokedLocally: Boolean(await this.vault.isAgentRevokedLocally(id)),
      vaultPaused: Boolean(await this.vault.paused()),
      assetAllowed: Boolean(await this.registry.isAssetAllowed(asset)),
      hasFundManagerRole: Boolean(
        await this.vault.hasRole(await this.vault.FUND_MANAGER_ROLE(), who),
      ),
      gasBalance: await this.provider.getBalance(who),
      tokenBalance: BigInt(await token.balanceOf(who)),
      allowance: BigInt(await token.allowance(who, vault)),
      agentBalance: BigInt(await this.vault.balanceOf(id, asset)),
      dailyLimit: BigInt(await this.vault.dailyLimitOf(id, asset)),
      spentToday: BigInt(await this.vault.spentToday(id, asset)),
      depositCap: BigInt(await this.vault.assetDepositCapOf(asset)),
      totalAccounted: BigInt(await this.vault.totalAccountedOf(asset)),
    };
  }

  /** Why the request cannot run; empty when it can. */
  static problems(
    request: VaultFundingRequest,
    state: VaultFundingState,
  ): string[] {
    const problems: string[] = [];
    const amount = (value: bigint) =>
      `${ethers.formatUnits(value, state.decimals)} ${state.symbol}`;
    if (request.deposit === 0n && request.dailyLimit === null) {
      problems.push(
        'Nothing to do: give a deposit amount, a daily limit, or both.',
      );
    }
    if (request.deposit < 0n || (request.dailyLimit ?? 0n) < 0n) {
      problems.push('Amounts cannot be negative.');
    }
    if (
      request.deposit >
      MAX_DEPOSIT_WHOLE_TOKENS * 10n ** BigInt(state.decimals)
    ) {
      problems.push(
        `Deposit ${amount(request.deposit)} is above the ${MAX_DEPOSIT_WHOLE_TOKENS} ${state.symbol} guard.`,
      );
    }
    if (state.agentStatus === 'NONE') {
      problems.push(
        'The agent is not registered on the Registry. Run chain-sync (or npm run chain:v2-backfill) first.',
      );
    }
    if (state.agentStatus === 'REVOKED' || state.revokedLocally) {
      problems.push('The agent is revoked; a revoked agent cannot be funded.');
    }
    if (!state.assetAllowed) {
      problems.push(`${state.symbol} is not allowed by Registry governance.`);
    }
    if (request.dailyLimit !== null && !state.hasFundManagerRole) {
      problems.push(
        `${state.fundManager} does not hold FUND_MANAGER_ROLE on AegoraSpendVault, so it cannot set the daily limit.`,
      );
    }
    if (request.deposit > 0n) {
      if (state.vaultPaused) {
        problems.push('AegoraSpendVault is paused; deposits are refused.');
      }
      if (state.tokenBalance < request.deposit) {
        problems.push(
          `${state.fundManager} holds ${amount(state.tokenBalance)}, less than the ${amount(request.deposit)} deposit.`,
        );
      }
      const next = state.totalAccounted + request.deposit;
      if (state.depositCap !== 0n && next > state.depositCap) {
        problems.push(
          `The deposit would take the vault to ${amount(next)}, above its ${amount(state.depositCap)} cap for this asset.`,
        );
      }
    }
    if (state.gasBalance === 0n) {
      problems.push(`${state.fundManager} has no ETH for gas.`);
    }
    return problems;
  }

  /** The writes the request needs, in order; writes already in place are left out. */
  static steps(
    request: VaultFundingRequest,
    state: VaultFundingState,
  ): VaultFundingStep[] {
    const steps: VaultFundingStep[] = [];
    if (request.deposit > 0n) {
      if (state.allowance < request.deposit) steps.push('approve');
      steps.push('deposit');
    }
    if (
      request.dailyLimit !== null &&
      request.dailyLimit !== state.dailyLimit
    ) {
      steps.push('setDailyLimit');
    }
    return steps;
  }

  /**
   * Sends the steps one by one, waiting for each receipt. Call only after
   * `problems` came back empty for a fresh `inspect`.
   */
  async execute(
    request: VaultFundingRequest,
    steps: VaultFundingStep[],
    onSent: (step: VaultFundingStep, txHash: string) => void = () => {},
  ): Promise<Record<VaultFundingStep, string | undefined>> {
    const id = toAgentBytes32(request.agentId);
    const token = new Contract(request.asset, TOKEN_ABI, this.fundManager);
    const sent: Record<VaultFundingStep, string | undefined> = {
      approve: undefined,
      deposit: undefined,
      setDailyLimit: undefined,
    };
    for (const step of steps) {
      const tx =
        step === 'approve'
          ? await token.approve(await this.vault.getAddress(), request.deposit)
          : step === 'deposit'
            ? await this.vault.deposit(id, request.asset, request.deposit)
            : await this.vault.setDailyLimit(
                id,
                request.asset,
                request.dailyLimit,
              );
      onSent(step, tx.hash);
      const receipt = await tx.wait();
      if (!receipt || receipt.status !== 1) {
        throw new Error(`${step} transaction ${tx.hash} did not succeed`);
      }
      sent[step] = tx.hash;
    }
    return sent;
  }
}

/**
 * Exact decimal text ("5", "0.25") to base units. No floating point: the
 * fraction may not have more digits than the token has decimals.
 */
export function parseTokenAmount(text: string, decimals: number): bigint {
  const value = text.trim();
  const match = /^(\d+)(?:\.(\d+))?$/.exec(value);
  if (!match) {
    throw new Error(`"${text}" is not an amount: use digits, like 5 or 0.25`);
  }
  const fraction = match[2] ?? '';
  if (fraction.length > decimals) {
    throw new Error(
      `"${text}" has more than ${decimals} decimal places for this token`,
    );
  }
  return ethers.parseUnits(value, decimals);
}
