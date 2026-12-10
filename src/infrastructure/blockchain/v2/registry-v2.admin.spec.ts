import type { Contract } from 'ethers';
import { ethers } from 'ethers';
import { ChainConfigError } from '../chain.errors';
import { RegistryV2Adapter } from './registry-v2.adapter';
import type { ProtocolV2Writer } from './protocol-v2-writer';

const WS = ethers.id('ws_1');
const APPROVER = '0x00000000000000000000000000000000000000c3';
const ASSET = '0x00000000000000000000000000000000000000b2';
const HOOK = '0x00000000000000000000000000000000000000d4';

function setup(
  state: {
    approverActive?: boolean;
    threshold?: number;
    assetAllowed?: boolean;
    hookAllowed?: boolean;
  } = {},
) {
  const registry = {
    isWorkspaceApprover: jest.fn(async () => state.approverActive ?? false),
    getWorkspaceApprovalThreshold: jest.fn(async () => state.threshold ?? 0),
    isAssetAllowed: jest.fn(async () => state.assetAllowed ?? false),
    isHookAllowed: jest.fn(async () => state.hookAllowed ?? false),
  };
  const writer = {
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
  const adapter = new RegistryV2Adapter(
    registry as unknown as Contract,
    writer as unknown as ProtocolV2Writer,
  );
  return { adapter, registry, writer };
}

describe('RegistryV2Adapter workspace approvers', () => {
  it('registers an approver that is not yet active', async () => {
    const { adapter, writer } = setup({ approverActive: false });

    await adapter.setWorkspaceApprover({
      workspaceId: 'ws_1',
      approver: APPROVER.toLowerCase(),
      active: true,
    });

    expect(writer.send).toHaveBeenCalledWith(
      expect.anything(),
      'AegoraRegistry',
      'setWorkspaceApprover',
      [WS, ethers.getAddress(APPROVER), true],
    );
  });

  it('replays an already-active approver as idempotent, keyed by the zero-padded address topic', async () => {
    const { adapter, writer } = setup({ approverActive: true });

    const result = await adapter.setWorkspaceApprover({
      workspaceId: 'ws_1',
      approver: APPROVER,
      active: true,
    });

    expect(writer.send).not.toHaveBeenCalled();
    expect(writer.findEvent).toHaveBeenCalledWith(
      expect.anything(),
      'WorkspaceApproverSet',
      [WS, ethers.zeroPadValue(ethers.getAddress(APPROVER), 32)],
      expect.any(Function),
    );
    expect(result.alreadyDone).toBe(true);
  });

  it('deactivates an approver through the same write path', async () => {
    const { adapter, writer } = setup({ approverActive: true });

    await adapter.setWorkspaceApprover({
      workspaceId: 'ws_1',
      approver: APPROVER,
      active: false,
    });

    expect(writer.send).toHaveBeenCalledWith(
      expect.anything(),
      'AegoraRegistry',
      'setWorkspaceApprover',
      [WS, ethers.getAddress(APPROVER), false],
    );
  });
});

describe('RegistryV2Adapter approval threshold', () => {
  it('writes a threshold that differs from the current one', async () => {
    const { adapter, writer } = setup({ threshold: 0 });

    await adapter.setWorkspaceApprovalThreshold({
      workspaceId: 'ws_1',
      threshold: 2,
    });

    expect(writer.send).toHaveBeenCalledWith(
      expect.anything(),
      'AegoraRegistry',
      'setWorkspaceApprovalThreshold',
      [WS, 2],
    );
  });

  it('replays an identical threshold as idempotent', async () => {
    const { adapter, writer } = setup({ threshold: 2 });

    const result = await adapter.setWorkspaceApprovalThreshold({
      workspaceId: 'ws_1',
      threshold: 2,
    });

    expect(writer.send).not.toHaveBeenCalled();
    expect(result.alreadyDone).toBe(true);
  });

  it.each([0, 17, 1.5, -1])(
    'rejects threshold %s before any write',
    async (threshold) => {
      const { adapter, writer } = setup();

      await expect(
        adapter.setWorkspaceApprovalThreshold({
          workspaceId: 'ws_1',
          threshold,
        }),
      ).rejects.toBeInstanceOf(ChainConfigError);
      expect(writer.send).not.toHaveBeenCalled();
    },
  );
});

describe('RegistryV2Adapter allowlists', () => {
  it('allows an asset that is not yet on the list', async () => {
    const { adapter, writer } = setup({ assetAllowed: false });

    await adapter.setAssetAllowed({ asset: ASSET, allowed: true });

    expect(writer.send).toHaveBeenCalledWith(
      expect.anything(),
      'AegoraRegistry',
      'setAssetAllowed',
      [ethers.getAddress(ASSET), true],
    );
  });

  it('replays an already-allowed asset as idempotent', async () => {
    const { adapter, writer } = setup({ assetAllowed: true });

    const result = await adapter.setAssetAllowed({
      asset: ASSET,
      allowed: true,
    });

    expect(writer.send).not.toHaveBeenCalled();
    expect(writer.findEvent).toHaveBeenCalledWith(
      expect.anything(),
      'AssetAllowlistUpdated',
      [ethers.zeroPadValue(ethers.getAddress(ASSET), 32)],
      expect.any(Function),
    );
    expect(result.alreadyDone).toBe(true);
  });

  it('keeps a hook off the list unless it is explicitly allowed', async () => {
    const { adapter, writer } = setup({ hookAllowed: false });

    await adapter.setHookAllowed({ hook: HOOK, allowed: false });

    expect(writer.send).not.toHaveBeenCalled();
    expect(writer.findEvent).toHaveBeenCalledWith(
      expect.anything(),
      'HookAllowlistUpdated',
      [ethers.zeroPadValue(ethers.getAddress(HOOK), 32)],
      expect.any(Function),
    );
  });

  it('allows a hook when it is not yet on the list', async () => {
    const { adapter, writer } = setup({ hookAllowed: false });

    await adapter.setHookAllowed({ hook: HOOK, allowed: true });

    expect(writer.send).toHaveBeenCalledWith(
      expect.anything(),
      'AegoraRegistry',
      'setHookAllowed',
      [ethers.getAddress(HOOK), true],
    );
  });

  it('exposes read-only approver and allowlist state', async () => {
    const { adapter } = setup({
      approverActive: true,
      assetAllowed: true,
    });

    await expect(
      adapter.isWorkspaceApprover({ workspaceId: 'ws_1', approver: APPROVER }),
    ).resolves.toBe(true);
    await expect(adapter.isAssetAllowed({ asset: ASSET })).resolves.toBe(true);
  });
});
