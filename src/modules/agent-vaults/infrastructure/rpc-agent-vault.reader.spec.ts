import { ConfigService } from '@nestjs/config';
import { toAgentBytes32 } from '../../../infrastructure/blockchain/v2/v2-ids';
import {
  AGENT_VAULT_CACHE_MS,
  RpcAgentVaultReader,
  type VaultContracts,
} from './rpc-agent-vault.reader';

const USDC = '0x036cbd53842c5426634e7929541ec2318f3dcf7e';
const EURC = '0x808456652fdb597867f38412077a9182bf77359f';

class TestReader extends RpcAgentVaultReader {
  calls = 0;
  constructor(
    config: ConfigService,
    private readonly fake: Partial<VaultContracts> & { fail?: Error },
  ) {
    super(config);
  }
  protected createContracts(): VaultContracts {
    const fake = this.fake;
    const count = () => {
      this.calls += 1;
      if (fake.fail) throw fake.fail;
    };
    return {
      vaultAddress: '0x00000000000000000000000000000000000000f1',
      paused: async () => (count(), false),
      agentStatus: async () => 1,
      revokedLocally: async () => false,
      balanceOf: async (_id, asset) => (asset === USDC ? 7_000_000n : 1n),
      dailyLimitOf: async () => 10_000_000n,
      spentToday: async () => 3_000_000n,
      ...fake,
    };
  }
}

const env = (o: Record<string, string | undefined> = {}) =>
  new ConfigService({
    PAYMENT_MANAGER_MODE: 'rpc-v2',
    CHAIN_ID: '84532',
    AEGORA_ASSET_ADDRESS_MAP: JSON.stringify({
      'eip155:84532:USDC': USDC,
      'eip155:84532:EURC': EURC,
    }),
    ...o,
  });

describe('RpcAgentVaultReader', () => {
  it('is not configured unless payments settle through V2 vaults', async () => {
    const reader = new TestReader(env({ PAYMENT_MANAGER_MODE: 'stub' }), {});
    await expect(reader.read('agt_1', null)).resolves.toMatchObject({
      configured: false,
    });
    expect(reader.calls).toBe(0);
  });

  it('reads the agent by its hashed on-chain id, limited to the budget assets', async () => {
    const seen: string[] = [];
    const reader = new TestReader(env(), {
      agentStatus: async (id) => (seen.push(id), 2),
    });
    const snapshot = await reader.read('agt_1', ['usdc']);
    expect(seen).toEqual([toAgentBytes32('agt_1')]);
    expect(snapshot).toEqual({
      configured: true,
      reachable: true,
      chainId: 84532,
      vaultAddress: '0x00000000000000000000000000000000000000f1',
      vaultPaused: false,
      agentStatus: 'PAUSED',
      revokedLocally: false,
      assets: [
        {
          symbol: 'USDC',
          address: USDC,
          balanceBaseUnits: '7000000',
          dailyLimitBaseUnits: '10000000',
          spentTodayBaseUnits: '3000000',
        },
      ],
    });
  });

  it('reads every mapped asset when there is no budget', async () => {
    const snapshot = await new TestReader(env(), {}).read('agt_1', null);
    expect(
      snapshot.configured &&
        snapshot.reachable &&
        snapshot.assets.map((a) => a.symbol),
    ).toEqual(['USDC', 'EURC']);
  });

  it('reports an unreachable chain without leaking the RPC URL', async () => {
    const reader = new TestReader(env(), {
      fail: new Error('could not reach https://rpc.example/v2/SECRETKEY'),
    });
    const snapshot = await reader.read('agt_1', null);
    expect(snapshot).toMatchObject({ configured: true, reachable: false });
    expect(JSON.stringify(snapshot)).not.toContain('SECRETKEY');
  });

  it('caches per agent for a short window', async () => {
    const reader = new TestReader(env(), {});
    await reader.read('agt_1', null, 1_000);
    await reader.read('agt_1', null, 1_500);
    expect(reader.calls).toBe(1);
    await reader.read('agt_2', null, 1_500);
    expect(reader.calls).toBe(2);
    await reader.read('agt_1', null, 1_000 + AGENT_VAULT_CACHE_MS + 1);
    expect(reader.calls).toBe(3);
  });
});
