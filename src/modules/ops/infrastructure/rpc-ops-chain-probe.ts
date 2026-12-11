import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Contract, JsonRpcProvider, computeAddress } from 'ethers';
import {
  lookupAssetAddress,
  parseAddressMap,
} from '../../../infrastructure/blockchain/address-map';
import type {
  OpsChainProbe,
  OpsChainSnapshot,
  OpsWalletRole,
  OpsWalletSnapshot,
} from '../ports/ops-chain-probe.port';

/** Each role's key env var. Only the derived public address leaves this class. */
const WALLET_KEYS: ReadonlyArray<[OpsWalletRole, string]> = [
  ['REGISTRAR', 'REGISTRAR_PRIVATE_KEY'],
  ['PAYMENT_AUTHORIZER', 'PAYMENT_AUTHORIZER_PRIVATE_KEY'],
  ['SETTLEMENT_SIGNER', 'SETTLEMENT_SIGNER_PRIVATE_KEY'],
  ['FUND_MANAGER', 'FUND_MANAGER_PRIVATE_KEY'],
];

const ERC20_BALANCE_ABI = [
  'function balanceOf(address account) view returns (uint256)',
];

/** Status pages refresh often; the RPC has rate limits. */
export const OPS_CHAIN_CACHE_MS = 15_000;

@Injectable()
export class RpcOpsChainProbe implements OpsChainProbe {
  private provider: JsonRpcProvider | null = null;
  private cached: { at: number; value: Promise<OpsChainSnapshot> } | null =
    null;

  constructor(private readonly config: ConfigService) {}

  snapshot(now = Date.now()): Promise<OpsChainSnapshot> {
    if (this.cached && now - this.cached.at < OPS_CHAIN_CACHE_MS) {
      return this.cached.value;
    }
    // Concurrent callers share one read; a failure is not cached past its window either.
    const value = this.read();
    this.cached = { at: now, value };
    return value;
  }

  private async read(): Promise<OpsChainSnapshot> {
    const rpcUrl = this.config.get<string>('BLOCKCHAIN_RPC_URL')?.trim();
    if (!rpcUrl) {
      return { configured: false };
    }
    try {
      this.provider ??= this.createProvider(rpcUrl);
      const provider = this.provider;
      const [network, block] = await Promise.all([
        provider.getNetwork(),
        provider.getBlock('latest'),
      ]);
      if (!block) throw new Error('the RPC returned no latest block');
      const chainId = Number(network.chainId);
      const usdc = lookupAssetAddress(
        parseAddressMap(this.config.get<string>('AEGORA_ASSET_ADDRESS_MAP')),
        'USDC',
        `eip155:${chainId}`,
      );

      const wallets: OpsWalletSnapshot[] = [];
      for (const [role, envName] of WALLET_KEYS) {
        const address = this.addressFor(envName);
        if (!address) continue;
        const [nativeWei, usdcBaseUnits] = await Promise.all([
          provider.getBalance(address),
          role === 'FUND_MANAGER' && usdc
            ? this.usdcBalance(provider, usdc, address)
            : Promise.resolve(null),
        ]);
        wallets.push({
          role,
          address,
          nativeWei: nativeWei.toString(),
          usdcBaseUnits:
            usdcBaseUnits === null ? null : usdcBaseUnits.toString(),
        });
      }

      const fundingOn =
        (this.config.get<string>('PAYMENT_MANAGER_MODE') ?? '')
          .trim()
          .toLowerCase() === 'rpc-v2' &&
        this.addressFor('FUND_MANAGER_PRIVATE_KEY');
      return {
        configured: true,
        reachable: true,
        chainId,
        blockNumber: block.number,
        blockAgeSeconds: Math.max(
          0,
          Math.floor(Date.now() / 1000) - Number(block.timestamp),
        ),
        wallets,
        autoFundCapBaseUnits: fundingOn
          ? this.config
              .get<string>('AEGORA_V2_AUTO_FUND_MAX_BASE_UNITS')
              ?.trim() || null
          : null,
      };
    } catch (err) {
      return {
        configured: true,
        reachable: false,
        error: redact(err instanceof Error ? err.message : String(err)),
      };
    }
  }

  /** Overridden in tests to answer without a network. */
  protected createProvider(rpcUrl: string): JsonRpcProvider {
    // Never answer from a stale cache (ADR-0017 lesson).
    return new JsonRpcProvider(rpcUrl, undefined, { cacheTimeout: -1 });
  }

  /** Overridden in tests to answer without a contract. */
  protected usdcBalance(
    provider: JsonRpcProvider,
    token: string,
    owner: string,
  ): Promise<bigint> {
    return new Contract(token, ERC20_BALANCE_ABI, provider).balanceOf(
      owner,
    ) as Promise<bigint>;
  }

  /** The public address of a configured key, or null. The key itself is never kept or logged. */
  private addressFor(envName: string): string | null {
    const key = this.config.get<string>(envName)?.trim();
    if (!key) return null;
    try {
      return computeAddress(key.startsWith('0x') ? key : `0x${key}`);
    } catch {
      return null;
    }
  }
}

/** RPC errors can echo the URL, which may carry an API key. */
function redact(message: string): string {
  return message
    .replace(/https?:\/\/\S+/g, '<rpc-url>')
    .replace(/0x[0-9a-fA-F]{64}/g, '0x<redacted>')
    .slice(0, 300);
}
