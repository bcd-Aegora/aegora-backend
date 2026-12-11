import { ConfigService } from '@nestjs/config';
import { Wallet, type JsonRpcProvider } from 'ethers';
import { OPS_CHAIN_CACHE_MS, RpcOpsChainProbe } from './rpc-ops-chain-probe';

const USDC = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';

type FakeChain = {
  chainId: bigint;
  blockTimestamp: number;
  balances: Record<string, bigint>;
  usdc: Record<string, bigint>;
  fail?: Error;
  reads: number;
};

class TestProbe extends RpcOpsChainProbe {
  constructor(
    config: ConfigService,
    private readonly chain: FakeChain,
  ) {
    super(config);
  }

  protected createProvider(): JsonRpcProvider {
    const chain = this.chain;
    return {
      getNetwork: async () => {
        chain.reads += 1;
        if (chain.fail) throw chain.fail;
        return { chainId: chain.chainId };
      },
      getBlock: async () => ({ number: 42, timestamp: chain.blockTimestamp }),
      getBalance: async (address: string) => chain.balances[address] ?? 0n,
    } as unknown as JsonRpcProvider;
  }

  protected usdcBalance(
    _p: JsonRpcProvider,
    token: string,
    owner: string,
  ): Promise<bigint> {
    expect(token.toLowerCase()).toBe(USDC.toLowerCase());
    return Promise.resolve(this.chain.usdc[owner] ?? 0n);
  }
}

describe('RpcOpsChainProbe', () => {
  const signer = Wallet.createRandom();
  const fundManager = Wallet.createRandom();

  const env = (overrides: Record<string, string | undefined> = {}) =>
    new ConfigService({
      BLOCKCHAIN_RPC_URL: 'https://base-sepolia.example/v2/SECRETAPIKEY',
      PAYMENT_MANAGER_MODE: 'rpc-v2',
      SETTLEMENT_SIGNER_PRIVATE_KEY: signer.privateKey,
      FUND_MANAGER_PRIVATE_KEY: fundManager.privateKey,
      AEGORA_V2_AUTO_FUND_MAX_BASE_UNITS: '10000000',
      AEGORA_ASSET_ADDRESS_MAP: JSON.stringify({ 'eip155:84532:USDC': USDC }),
      ...overrides,
    });

  const fakeChain = (overrides: Partial<FakeChain> = {}): FakeChain => ({
    chainId: 84532n,
    blockTimestamp: Math.floor(Date.now() / 1000) - 4,
    balances: { [signer.address]: 5n, [fundManager.address]: 7n },
    usdc: { [fundManager.address]: 25_000_000n },
    reads: 0,
    ...overrides,
  });

  it('reports not configured without an RPC URL', async () => {
    const probe = new TestProbe(
      env({ BLOCKCHAIN_RPC_URL: undefined }),
      fakeChain(),
    );
    await expect(probe.snapshot()).resolves.toEqual({ configured: false });
  });

  it('reads the head and each configured wallet by its public address only', async () => {
    const snapshot = await new TestProbe(env(), fakeChain()).snapshot();
    expect(snapshot).toMatchObject({
      configured: true,
      reachable: true,
      chainId: 84532,
      blockNumber: 42,
      autoFundCapBaseUnits: '10000000',
      wallets: [
        {
          role: 'SETTLEMENT_SIGNER',
          address: signer.address,
          nativeWei: '5',
          usdcBaseUnits: null,
        },
        {
          role: 'FUND_MANAGER',
          address: fundManager.address,
          nativeWei: '7',
          usdcBaseUnits: '25000000',
        },
      ],
    });
    if (snapshot.configured && snapshot.reachable) {
      expect(snapshot.blockAgeSeconds).toBeGreaterThanOrEqual(4);
    }
    const serialized = JSON.stringify(snapshot);
    expect(serialized).not.toContain(signer.privateKey.slice(2));
    expect(serialized).not.toContain(fundManager.privateKey.slice(2));
  });

  it('has no funding cap when payments are not on chain', async () => {
    const snapshot = await new TestProbe(
      env({ PAYMENT_MANAGER_MODE: 'stub' }),
      fakeChain(),
    ).snapshot();
    expect(snapshot).toMatchObject({ autoFundCapBaseUnits: null });
  });

  it('reports an unreachable RPC without leaking its URL or keys', async () => {
    const chain = fakeChain({
      fail: new Error(
        `request to https://base-sepolia.example/v2/SECRETAPIKEY failed ${signer.privateKey}`,
      ),
    });
    const snapshot = await new TestProbe(env(), chain).snapshot();
    expect(snapshot).toMatchObject({ configured: true, reachable: false });
    const serialized = JSON.stringify(snapshot);
    expect(serialized).not.toContain('SECRETAPIKEY');
    expect(serialized).not.toContain(signer.privateKey.slice(2));
    expect(serialized).toContain('<rpc-url>');
  });

  it('caches a read for a short window to spare the RPC', async () => {
    const chain = fakeChain();
    const probe = new TestProbe(env(), chain);
    const t0 = 1_000_000;
    await Promise.all([probe.snapshot(t0), probe.snapshot(t0 + 1)]);
    expect(chain.reads).toBe(1);
    await probe.snapshot(t0 + OPS_CHAIN_CACHE_MS + 1);
    expect(chain.reads).toBe(2);
  });
});
