import type { Contract } from 'ethers';
import { ethers } from 'ethers';
import { ChainRevertError } from '../chain.errors';
import { RegistryV2Adapter } from './registry-v2.adapter';
import type { ProtocolV2Writer } from './protocol-v2-writer';

const ASSET = '0x3333333333333333333333333333333333333333';
const PAYTO = '0x4444444444444444444444444444444444444444';
const META = `0x${'9'.repeat(64)}`;
const WS = ethers.id('ws_1');
const AGENT = ethers.id('agent_1');
const PROVIDER = ethers.id('prov_1');
const POLICY = `0x${'8'.repeat(64)}`;

function fakeWriter() {
  return {
    send: jest.fn(async () => ({
      txHash: '0xnew',
      blockNumber: 1,
      alreadyDone: false,
    })),
    findEvent: jest.fn(async () => ({
      txHash: '0xold',
      blockNumber: 2,
      alreadyDone: true,
    })),
  };
}

function setup(state: Record<string, unknown>) {
  const registry = {
    getAgent: jest.fn(
      async () =>
        state.agent ?? { status: 0, workspaceId: '0x', metadataHash: '0x' },
    ),
    getAgentAssetLimit: jest.fn(
      async () =>
        state.limit ?? {
          hardLimitBaseUnits: 0n,
          autonomousLimitBaseUnits: 0n,
          configured: false,
        },
    ),
    getProvider: jest.fn(
      async () =>
        state.provider ?? {
          workspaceId: '0x',
          status: 0,
          payTo: ethers.ZeroAddress,
          metadataHash: '0x',
        },
    ),
    getPolicy: jest.fn(
      async () =>
        state.policy ?? {
          workspaceId: '0x',
          policyHash: '0x',
          version: 0n,
          exists: false,
          expiresAt: 0n,
          revoked: false,
        },
    ),
    isPolicyActive: jest.fn(async () => true),
  };
  const writer = fakeWriter();
  const adapter = new RegistryV2Adapter(
    registry as unknown as Contract,
    writer as unknown as ProtocolV2Writer,
  );
  return { adapter, registry, writer };
}

describe('RegistryV2Adapter', () => {
  it('registers a new agent under its workspace scope', async () => {
    const { adapter, writer } = setup({});
    const result = await adapter.registerAgent({
      workspaceId: 'ws_1',
      agentId: 'agent_1',
      metadataHash: META,
    });
    expect(writer.send).toHaveBeenCalledWith(
      expect.anything(),
      'AegoraRegistry',
      'registerAgent',
      [WS, AGENT, META],
    );
    expect(result.alreadyDone).toBe(false);
  });

  it('replays registerAgent as idempotent when the identity is identical', async () => {
    const { adapter, writer } = setup({
      agent: { status: 1, workspaceId: WS, metadataHash: META },
    });
    const result = await adapter.registerAgent({
      workspaceId: 'ws_1',
      agentId: 'agent_1',
      metadataHash: META,
    });
    expect(writer.send).not.toHaveBeenCalled();
    expect(writer.findEvent).toHaveBeenCalledWith(
      expect.anything(),
      'AgentRegistered',
      [AGENT],
      expect.any(Function),
    );
    expect(result.alreadyDone).toBe(true);
  });

  it('fails closed when an agent id is reused with a different identity', async () => {
    const { adapter, writer } = setup({
      agent: {
        status: 1,
        workspaceId: ethers.id('other_ws'),
        metadataHash: META,
      },
    });
    await expect(
      adapter.registerAgent({
        workspaceId: 'ws_1',
        agentId: 'agent_1',
        metadataHash: META,
      }),
    ).rejects.toBeInstanceOf(ChainRevertError);
    expect(writer.send).not.toHaveBeenCalled();
    expect(writer.findEvent).not.toHaveBeenCalled();
  });

  it('sends per-asset limits with the checksummed asset address', async () => {
    const { adapter, writer } = setup({});
    await adapter.setAgentAssetLimits({
      agentId: 'agent_1',
      asset: ASSET,
      hardLimit: 1_000n,
      autonomousLimit: 100n,
    });
    expect(writer.send).toHaveBeenCalledWith(
      expect.anything(),
      'AegoraRegistry',
      'setAgentAssetLimits',
      [AGENT, ethers.getAddress(ASSET), 1_000n, 100n],
    );
  });

  it('replays identical asset limits using a zero-padded indexed asset topic', async () => {
    const { adapter, writer } = setup({
      limit: {
        hardLimitBaseUnits: 1_000n,
        autonomousLimitBaseUnits: 100n,
        configured: true,
      },
    });
    await adapter.setAgentAssetLimits({
      agentId: 'agent_1',
      asset: ASSET,
      hardLimit: 1_000n,
      autonomousLimit: 100n,
    });
    expect(writer.send).not.toHaveBeenCalled();
    expect(writer.findEvent).toHaveBeenCalledWith(
      expect.anything(),
      'AgentAssetLimitsSet',
      [AGENT, ethers.zeroPadValue(ASSET, 32)],
      expect.any(Function),
    );
  });

  it('only sends a status change when the state differs', async () => {
    const same = setup({
      agent: { status: 2, workspaceId: WS, metadataHash: META },
    });
    await same.adapter.setAgentStatus({ agentId: 'agent_1', status: 'PAUSED' });
    expect(same.writer.send).not.toHaveBeenCalled();
    expect(same.writer.findEvent).toHaveBeenCalledWith(
      expect.anything(),
      'AgentStatusChanged',
      [AGENT],
      expect.any(Function),
    );

    const diff = setup({
      agent: { status: 1, workspaceId: WS, metadataHash: META },
    });
    await diff.adapter.setAgentStatus({
      agentId: 'agent_1',
      status: 'REVOKED',
    });
    expect(diff.writer.send).toHaveBeenCalledWith(
      expect.anything(),
      'AegoraRegistry',
      'setAgentStatus',
      [AGENT, 3],
    );
  });

  it('replays identical provider registration and scopes it by workspace', async () => {
    const { adapter, writer, registry } = setup({
      provider: {
        workspaceId: WS,
        status: 1,
        payTo: ethers.getAddress(PAYTO),
        metadataHash: META,
      },
    });
    await adapter.registerProvider({
      workspaceId: 'ws_1',
      providerId: 'prov_1',
      payTo: PAYTO,
      metadataHash: META,
    });
    expect(registry.getProvider).toHaveBeenCalledWith(WS, PROVIDER);
    expect(writer.send).not.toHaveBeenCalled();
    expect(writer.findEvent).toHaveBeenCalledWith(
      expect.anything(),
      'ProviderRegistered',
      [WS, PROVIDER],
      expect.any(Function),
    );
  });

  it('rejects setProviderPayTo for an unknown provider before sending', async () => {
    const { adapter, writer } = setup({});
    await expect(
      adapter.setProviderPayTo({
        workspaceId: 'ws_1',
        providerId: 'prov_1',
        payTo: PAYTO,
      }),
    ).rejects.toThrow(/unknown provider/);
    expect(writer.send).not.toHaveBeenCalled();
  });

  it('replays an identical policy anchor and sends a new version', async () => {
    const identical = setup({
      policy: {
        workspaceId: WS,
        policyHash: POLICY,
        version: 2n,
        exists: true,
        expiresAt: 0n,
        revoked: false,
      },
    });
    await identical.adapter.anchorPolicy({
      agentId: 'agent_1',
      policyHash: POLICY,
      version: 2n,
      expiresAt: 0n,
    });
    expect(identical.writer.send).not.toHaveBeenCalled();
    expect(identical.writer.findEvent).toHaveBeenCalledWith(
      expect.anything(),
      'PolicyAnchored',
      [AGENT],
      expect.any(Function),
    );

    const next = setup({});
    await next.adapter.anchorPolicy({
      agentId: 'agent_1',
      policyHash: POLICY.slice(2),
      version: 3n,
      expiresAt: 0n,
    });
    expect(next.writer.send).toHaveBeenCalledWith(
      expect.anything(),
      'AegoraRegistry',
      'anchorPolicy',
      [AGENT, POLICY, 3n, 0n],
    );
  });

  it('replays revokePolicy when the policy is already revoked', async () => {
    const { adapter, writer } = setup({
      policy: {
        workspaceId: WS,
        policyHash: POLICY,
        version: 1n,
        exists: true,
        expiresAt: 0n,
        revoked: true,
      },
    });
    await adapter.revokePolicy({ agentId: 'agent_1' });
    expect(writer.send).not.toHaveBeenCalled();
    expect(writer.findEvent).toHaveBeenCalledWith(
      expect.anything(),
      'PolicyRevoked',
      [AGENT],
      expect.any(Function),
    );
  });

  it('exposes read-only policy activity', async () => {
    const { adapter } = setup({});
    await expect(adapter.isPolicyActive({ agentId: 'agent_1' })).resolves.toBe(
      true,
    );
  });
});
