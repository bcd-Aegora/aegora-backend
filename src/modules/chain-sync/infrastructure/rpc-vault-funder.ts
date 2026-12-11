import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ChainConfigError } from '../../../infrastructure/blockchain/chain.errors';
import { connectProtocolV2 } from '../../../infrastructure/blockchain/v2/protocol-v2-connection';
import { VaultFunding } from '../../../infrastructure/blockchain/v2/vault-funding';
import type { VaultFunder } from '../ports/vault-funder.port';

/**
 * Funds agent vaults with FUND_MANAGER_PRIVATE_KEY, when it is set together
 * with PAYMENT_MANAGER_MODE=rpc-v2 (validateEnv allows it on testnets only).
 * FUND_MANAGER_ROLE can also withdraw every agent's balance: keep the float
 * in that wallet small.
 *
 * Writes from this wallet are serialized, so its nonces never collide.
 */
@Injectable()
export class RpcVaultFunder implements VaultFunder, OnApplicationBootstrap {
  private readonly logger = new Logger(RpcVaultFunder.name);
  readonly enabled: boolean;
  private readonly maxBaseUnits: bigint;
  private funding: Promise<VaultFunding> | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly config: ConfigService) {
    const mode = (config.get<string>('PAYMENT_MANAGER_MODE') ?? '')
      .trim()
      .toLowerCase();
    this.enabled =
      mode === 'rpc-v2' &&
      Boolean(config.get<string>('FUND_MANAGER_PRIVATE_KEY')?.trim());
    this.maxBaseUnits = this.enabled
      ? BigInt(
          config.get<string>('AEGORA_V2_AUTO_FUND_MAX_BASE_UNITS')?.trim() ||
            '0',
        )
      : 0n;
  }

  /** Reports a missing role loudly, without stopping the API. */
  async onApplicationBootstrap(): Promise<void> {
    if (!this.enabled) return;
    try {
      const funding = await this.connect();
      const who = await funding.fundManagerAddress();
      if (!(await funding.hasFundManagerRole())) {
        this.logger.error(
          `Automatic vault funding is on, but ${who} does not hold FUND_MANAGER_ROLE on AegoraSpendVault: policy syncs will fail until it does`,
        );
        return;
      }
      this.logger.log(
        `Automatic vault funding on: ${who}, up to ${this.maxBaseUnits} base units per agent`,
      );
    } catch (err) {
      this.logger.error(
        `Automatic vault funding could not connect: ${redact(err instanceof Error ? err.message : String(err))}`,
      );
    }
  }

  topUp(input: {
    agentId: string;
    asset: string;
    dailyBudgetBaseUnits: bigint;
  }): Promise<{ txHash: string | null }> {
    if (!this.enabled) {
      return Promise.resolve({ txHash: null });
    }
    const run = this.queue.then(() => this.fund(input));
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async fund(input: {
    agentId: string;
    asset: string;
    dailyBudgetBaseUnits: bigint;
  }): Promise<{ txHash: string | null }> {
    const funding = await this.connect();
    const state = await funding.inspect(input.agentId, input.asset);
    const budget = input.dailyBudgetBaseUnits;
    const target = budget < this.maxBaseUnits ? budget : this.maxBaseUnits;
    const request = {
      agentId: input.agentId,
      asset: input.asset,
      deposit: target > state.agentBalance ? target - state.agentBalance : 0n,
      dailyLimit: budget,
    };
    const problems = VaultFunding.problems(request, state);
    if (problems.length > 0) {
      throw new Error(
        `Automatic vault funding for agent ${input.agentId}: ${problems.join(' ')}`,
      );
    }
    const steps = VaultFunding.steps(request, state);
    if (steps.length === 0) return { txHash: null };
    const sent = await funding.execute(request, steps);
    this.logger.log(
      `Vault funded for agent ${input.agentId}: ${steps.join(', ')} (deposit ${request.deposit}, daily limit ${budget})`,
    );
    return { txHash: sent.deposit ?? sent.setDailyLimit ?? null };
  }

  private connect(): Promise<VaultFunding> {
    this.funding ??= connectProtocolV2({
      rpcUrl: required(this.config, 'BLOCKCHAIN_RPC_URL'),
      expectedChainId: Number(required(this.config, 'CHAIN_ID')),
      manifestPath: required(this.config, 'AEGORA_DEPLOYMENT_MANIFEST_PATH'),
      signerPrivateKey: required(this.config, 'FUND_MANAGER_PRIVATE_KEY'),
      fromBlock: 0,
    })
      .then(
        (connection) =>
          new VaultFunding(
            connection.provider,
            connection.signer,
            connection.manifest,
          ),
      )
      .catch((err: unknown) => {
        this.funding = null;
        throw err;
      });
    return this.funding;
  }
}

function required(config: ConfigService, key: string): string {
  const value = config.get<string>(key)?.trim();
  if (!value) throw new ChainConfigError(`missing ${key}`);
  return value;
}

function redact(message: string): string {
  return message.replace(/0x[a-fA-F0-9]{64}/g, '0x[redacted]');
}
