import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ChainConfigError,
  ChainDisabledError,
} from '../../../infrastructure/blockchain/chain.errors';
import { createRegistryV2Adapter } from '../../../infrastructure/blockchain/v2/registry-v2.factory';
import type { RegistryV2Adapter } from '../../../infrastructure/blockchain/v2/registry-v2.adapter';
import type { WorkspaceApproverChainPort } from '../ports/workspace-approver-chain.port';

/**
 * Registry approver writes for `PAYMENT_MANAGER_MODE=rpc-v2`.
 *
 * - Outside rpc-v2 the write throws `ChainDisabledError`, so the job is SKIPPED, not failed.
 * - The connection is lazy: the API boots without `REGISTRY_REGISTRAR_PRIVATE_KEY`, and a failed
 *   connect is not cached, so a later job retries once the config is fixed.
 */
@Injectable()
export class RegistryV2WorkspaceApproverAdapter
  implements WorkspaceApproverChainPort
{
  private adapter: RegistryV2Adapter | null = null;
  private pending: Promise<RegistryV2Adapter> | null = null;

  constructor(private readonly config: ConfigService) {}

  async setApprover(input: {
    workspaceId: string;
    approver: string;
    active: boolean;
  }) {
    return (await this.registry()).setWorkspaceApprover(input);
  }

  async setThreshold(input: { workspaceId: string; threshold: number }) {
    return (await this.registry()).setWorkspaceApprovalThreshold(input);
  }

  private async registry(): Promise<RegistryV2Adapter> {
    if (this.config.get<string>('PAYMENT_MANAGER_MODE') !== 'rpc-v2') {
      throw new ChainDisabledError(
        'PAYMENT_MANAGER_MODE is not rpc-v2; Registry approver write not required',
      );
    }
    if (this.adapter) {
      return this.adapter;
    }
    this.pending ??= createRegistryV2Adapter({
      rpcUrl: required(this.config, 'BLOCKCHAIN_RPC_URL'),
      expectedChainId: Number(required(this.config, 'CHAIN_ID')),
      manifestPath: required(this.config, 'AEGORA_DEPLOYMENT_MANIFEST_PATH'),
      signerPrivateKey: required(this.config, 'REGISTRY_REGISTRAR_PRIVATE_KEY'),
      fromBlock: Number(
        this.config.get<string>('AEGORA_V2_DEPLOYMENT_BLOCK') ?? 0,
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
