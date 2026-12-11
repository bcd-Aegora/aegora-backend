import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ChainConfigError } from '../../../infrastructure/blockchain/chain.errors';
import type { RegistryV2Adapter } from '../../../infrastructure/blockchain/v2/registry-v2.adapter';
import { createRegistryV2Adapter } from '../../../infrastructure/blockchain/v2/registry-v2.factory';
import type { RegistryV2Writer } from '../ports/registry-v2-writer.port';

/**
 * The V2 Registry, written with REGISTRAR_PRIVATE_KEY (ADR-0017).
 *
 * With PAYMENT_MANAGER_MODE=rpc-v2 it connects during startup and the API
 * refuses to start unless the manifest, chain id and contract check out and
 * the key holds REGISTRAR_ROLE. In other modes it never connects.
 * No fallback to another role's key: registration is its own role.
 */
@Injectable()
export class RpcRegistryV2Writer
  implements RegistryV2Writer, OnApplicationBootstrap
{
  private readonly logger = new Logger(RpcRegistryV2Writer.name);
  private adapter: RegistryV2Adapter | null = null;
  private pending: Promise<RegistryV2Adapter> | null = null;

  constructor(private readonly config: ConfigService) {}

  async onApplicationBootstrap(): Promise<void> {
    const mode = (this.config.get<string>('PAYMENT_MANAGER_MODE') ?? '')
      .trim()
      .toLowerCase();
    if (mode !== 'rpc-v2') return;
    try {
      await this.connect();
    } catch (err) {
      const message = redact(err instanceof Error ? err.message : String(err));
      throw new ChainConfigError(
        `Registry sync cannot start with PAYMENT_MANAGER_MODE=rpc-v2: ${message}`,
      );
    }
    this.logger.log('V2 Registry sync connected; registrar role verified');
  }

  async registerAgent(input: Parameters<RegistryV2Writer['registerAgent']>[0]) {
    return (await this.connect()).registerAgent(input);
  }

  async setAgentStatus(
    input: Parameters<RegistryV2Writer['setAgentStatus']>[0],
  ) {
    return (await this.connect()).setAgentStatus(input);
  }

  async anchorPolicy(input: Parameters<RegistryV2Writer['anchorPolicy']>[0]) {
    return (await this.connect()).anchorPolicy(input);
  }

  async setAgentAssetLimits(
    input: Parameters<RegistryV2Writer['setAgentAssetLimits']>[0],
  ) {
    return (await this.connect()).setAgentAssetLimits(input);
  }

  async getAgentAssetLimit(
    input: Parameters<RegistryV2Writer['getAgentAssetLimit']>[0],
  ) {
    return (await this.connect()).getAgentAssetLimit(input);
  }

  async isAssetAllowed(input: { asset: string }) {
    return (await this.connect()).isAssetAllowed(input);
  }

  async registerProvider(
    input: Parameters<RegistryV2Writer['registerProvider']>[0],
  ) {
    return (await this.connect()).registerProvider(input);
  }

  async setProviderStatus(
    input: Parameters<RegistryV2Writer['setProviderStatus']>[0],
  ) {
    return (await this.connect()).setProviderStatus(input);
  }

  async setWorkspaceApprover(
    input: Parameters<RegistryV2Writer['setWorkspaceApprover']>[0],
  ) {
    return (await this.connect()).setWorkspaceApprover(input);
  }

  async setWorkspaceApprovalThreshold(
    input: Parameters<RegistryV2Writer['setWorkspaceApprovalThreshold']>[0],
  ) {
    return (await this.connect()).setWorkspaceApprovalThreshold(input);
  }

  private async connect(): Promise<RegistryV2Adapter> {
    if (this.adapter) return this.adapter;
    this.pending ??= createRegistryV2Adapter({
      rpcUrl: required(this.config, 'BLOCKCHAIN_RPC_URL'),
      expectedChainId: Number(required(this.config, 'CHAIN_ID')),
      manifestPath: required(this.config, 'AEGORA_DEPLOYMENT_MANIFEST_PATH'),
      signerPrivateKey: required(this.config, 'REGISTRAR_PRIVATE_KEY'),
      fromBlock: Number(
        this.config.get<string>('AEGORA_V2_DEPLOYMENT_BLOCK') || 0,
      ),
    })
      .then((adapter) => {
        this.adapter = adapter;
        return adapter;
      })
      .finally(() => {
        this.pending = null;
      });
    return this.pending;
  }
}

function required(config: ConfigService, key: string): string {
  const value = config.get<string>(key)?.trim();
  if (!value) {
    throw new ChainConfigError(`missing ${key}`);
  }
  return value;
}

function redact(message: string): string {
  return message.replace(/0x[a-fA-F0-9]{64}/g, '0x[redacted]');
}
