import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Contract, JsonRpcProvider } from 'ethers';
import path from 'node:path';
import {
  assetsForNetwork,
  parseAddressMap,
} from '../../../infrastructure/blockchain/address-map';
import {
  REGISTRY_V2_ABI,
  SPEND_VAULT_V2_ABI,
} from '../../../infrastructure/blockchain/v2/protocol-v2-abi';
import { toAgentBytes32 } from '../../../infrastructure/blockchain/v2/v2-ids';
import { loadProtocolV2Manifest } from '../../../infrastructure/blockchain/v2-manifest';
import type {
  AgentVaultReader,
  AgentVaultSnapshot,
  OnChainAgentStatus,
} from '../ports/agent-vault.reader';

/** `IAegoraRegistry.EntityStatus`. */
const AGENT_STATUS: readonly OnChainAgentStatus[] = [
  'NONE',
  'ACTIVE',
  'PAUSED',
  'REVOKED',
];

/** Agent pages poll; the RPC has rate limits. */
export const AGENT_VAULT_CACHE_MS = 10_000;

/** The contract calls this reader makes. Tests replace them without a chain. */
export type VaultContracts = {
  vaultAddress: string;
  paused(): Promise<boolean>;
  agentStatus(agentId: string): Promise<number>;
  revokedLocally(agentId: string): Promise<boolean>;
  balanceOf(agentId: string, asset: string): Promise<bigint>;
  dailyLimitOf(agentId: string, asset: string): Promise<bigint>;
  spentToday(agentId: string, asset: string): Promise<bigint>;
};

@Injectable()
export class RpcAgentVaultReader implements AgentVaultReader {
  private contracts: VaultContracts | null = null;
  private readonly cache = new Map<
    string,
    { at: number; value: Promise<AgentVaultSnapshot> }
  >();

  constructor(private readonly config: ConfigService) {}

  read(
    agentId: string,
    assetSymbols: string[] | null,
    now = Date.now(),
  ): Promise<AgentVaultSnapshot> {
    const key = `${agentId}|${assetSymbols?.join(',') ?? '*'}`;
    const hit = this.cache.get(key);
    if (hit && now - hit.at < AGENT_VAULT_CACHE_MS) return hit.value;
    const value = this.readUncached(agentId, assetSymbols);
    this.cache.set(key, { at: now, value });
    if (this.cache.size > 500) {
      // Bounded: drop the oldest entry.
      this.cache.delete(this.cache.keys().next().value as string);
    }
    return value;
  }

  private async readUncached(
    agentId: string,
    assetSymbols: string[] | null,
  ): Promise<AgentVaultSnapshot> {
    const mode = (this.config.get<string>('PAYMENT_MANAGER_MODE') ?? '')
      .trim()
      .toLowerCase();
    if (mode !== 'rpc-v2') {
      return {
        configured: false,
        reason:
          'Payments do not settle through on-chain vaults in this deployment.',
      };
    }
    const chainId = Number(this.config.get<string>('CHAIN_ID'));
    const network = `eip155:${chainId}`;
    try {
      const contracts = this.connect(chainId);
      const wanted = assetSymbols?.map((s) => s.toUpperCase()) ?? null;
      const assets = assetsForNetwork(
        parseAddressMap(this.config.get<string>('AEGORA_ASSET_ADDRESS_MAP')),
        network,
      ).filter(
        (a) => wanted === null || wanted.includes(a.symbol.toUpperCase()),
      );

      const id = toAgentBytes32(agentId);
      const [vaultPaused, status, revokedLocally, balances] = await Promise.all(
        [
          contracts.paused(),
          contracts.agentStatus(id),
          contracts.revokedLocally(id),
          Promise.all(
            assets.map(async (asset) => {
              const [balance, limit, spent] = await Promise.all([
                contracts.balanceOf(id, asset.address),
                contracts.dailyLimitOf(id, asset.address),
                contracts.spentToday(id, asset.address),
              ]);
              return {
                symbol: asset.symbol,
                address: asset.address,
                balanceBaseUnits: balance.toString(),
                dailyLimitBaseUnits: limit.toString(),
                spentTodayBaseUnits: spent.toString(),
              };
            }),
          ),
        ],
      );
      const agentStatus = AGENT_STATUS[status];
      if (!agentStatus)
        throw new Error(`unexpected on-chain agent status ${status}`);
      return {
        configured: true,
        reachable: true,
        chainId,
        vaultAddress: contracts.vaultAddress,
        vaultPaused,
        agentStatus,
        revokedLocally,
        assets: balances,
      };
    } catch (err) {
      // A failed read is cached only for its short window, like a good one.
      return {
        configured: true,
        reachable: false,
        error: redact(err instanceof Error ? err.message : String(err)),
      };
    }
  }

  private connect(chainId: number): VaultContracts {
    this.contracts ??= this.createContracts(chainId);
    return this.contracts;
  }

  /** Overridden in tests. Read-only: no signer is ever attached. */
  protected createContracts(chainId: number): VaultContracts {
    const rpcUrl = this.config.get<string>('BLOCKCHAIN_RPC_URL')?.trim();
    const manifestPath = this.config
      .get<string>('AEGORA_DEPLOYMENT_MANIFEST_PATH')
      ?.trim();
    if (!rpcUrl) throw new Error('BLOCKCHAIN_RPC_URL is not configured');
    if (!manifestPath) {
      throw new Error('AEGORA_DEPLOYMENT_MANIFEST_PATH is not configured');
    }
    const manifest = loadProtocolV2Manifest(
      path.isAbsolute(manifestPath)
        ? manifestPath
        : path.resolve(process.cwd(), manifestPath),
    );
    if (manifest.chainId !== chainId) {
      throw new Error('Deployment manifest chainId does not match CHAIN_ID');
    }
    const provider = new JsonRpcProvider(rpcUrl, undefined, {
      cacheTimeout: -1,
    });
    const vault = new Contract(
      manifest.contracts.AegoraSpendVault,
      SPEND_VAULT_V2_ABI,
      provider,
    );
    const registry = new Contract(
      manifest.contracts.AegoraRegistry,
      REGISTRY_V2_ABI,
      provider,
    );
    return {
      vaultAddress: manifest.contracts.AegoraSpendVault,
      paused: async () => Boolean(await vault.paused()),
      agentStatus: async (id) => Number((await registry.getAgent(id)).status),
      revokedLocally: async (id) =>
        Boolean(await vault.isAgentRevokedLocally(id)),
      balanceOf: async (id, asset) => BigInt(await vault.balanceOf(id, asset)),
      dailyLimitOf: async (id, asset) =>
        BigInt(await vault.dailyLimitOf(id, asset)),
      spentToday: async (id, asset) =>
        BigInt(await vault.spentToday(id, asset)),
    };
  }
}

/** RPC errors can echo the URL, which may carry an API key. */
function redact(message: string): string {
  return message
    .replace(/https?:\/\/\S+/g, '<rpc-url>')
    .replace(/0x[0-9a-fA-F]{64}/g, '0x<redacted>')
    .slice(0, 300);
}
