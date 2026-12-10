import type { Contract } from 'ethers';
import { ethers } from 'ethers';
import type { ProtocolV2Writer } from './protocol-v2-writer';
import { SpendVaultV2Adapter } from './spend-vault-v2.adapter';

const ASSET = '0x00000000000000000000000000000000000000b2';
const PAYTO = '0x00000000000000000000000000000000000000a1';

const EXECUTION = {
  paymentId: 'prq_1',
  agentId: 'agt_1',
  asset: ASSET,
  payTo: PAYTO,
  amountBaseUnits: 1_000_000n,
};

function setup(status: number) {
  const vault = {
    balanceOf: jest.fn(async () => 5_000_000n),
  };
  const manager = {
    getAuthorization: jest.fn(async () => ({ status })),
  };
  const writer = {
    send: jest.fn(async () => ({
      txHash: `0x${'c'.repeat(64)}`,
      blockNumber: 7,
      alreadyDone: false,
    })),
    findEvent: jest.fn(async (..._args: unknown[]) => ({
      txHash: `0x${'d'.repeat(64)}`,
      blockNumber: 6,
      alreadyDone: true,
    })),
  };
  const adapter = new SpendVaultV2Adapter(
    vault as unknown as Contract,
    manager as unknown as Contract,
    writer as unknown as ProtocolV2Writer,
  );
  return { adapter, vault, manager, writer };
}

describe('SpendVaultV2Adapter', () => {
  it('pays through the multi-asset executePayment with the hook fields zeroed', async () => {
    const { adapter, writer } = setup(1);

    const result = await adapter.executePayment(EXECUTION);

    expect(writer.send).toHaveBeenCalledWith(
      expect.anything(),
      'AegoraSpendVault',
      'executePayment',
      [
        ethers.id('prq_1'),
        ethers.id('agt_1'),
        ethers.getAddress(ASSET),
        ethers.getAddress(PAYTO),
        1_000_000n,
        ethers.ZeroAddress,
        '0x',
      ],
    );
    expect(result.alreadyDone).toBe(false);
  });

  it('looks up the original transfer instead of paying again when the authorization is consumed', async () => {
    const { adapter, writer } = setup(2);

    const result = await adapter.executePayment(EXECUTION);

    expect(writer.send).not.toHaveBeenCalled();
    expect(writer.findEvent).toHaveBeenCalledWith(
      expect.anything(),
      'PaymentExecuted',
      [
        ethers.id('prq_1'),
        ethers.id('agt_1'),
        ethers.zeroPadValue(ethers.getAddress(ASSET), 32),
      ],
      expect.any(Function),
    );
    expect(result.alreadyDone).toBe(true);
  });

  it('matches the replayed transfer by payee and amount', async () => {
    const { adapter, writer } = setup(2);
    await adapter.findExecution(EXECUTION);
    const matches = writer.findEvent.mock.calls[0][3] as (
      args: ethers.Result,
    ) => boolean;

    expect(
      matches({ payTo: ethers.getAddress(PAYTO), amount: 1_000_000n } as never),
    ).toBe(true);
    expect(
      matches({ payTo: ethers.getAddress(PAYTO), amount: 1n } as never),
    ).toBe(false);
    expect(
      matches({
        payTo: '0x00000000000000000000000000000000000000ff',
        amount: 1_000_000n,
      } as never),
    ).toBe(false);
  });

  it('rejects a non-positive amount before any read or write', async () => {
    const { adapter, writer, manager } = setup(1);

    await expect(
      adapter.executePayment({ ...EXECUTION, amountBaseUnits: 0n }),
    ).rejects.toThrow('amountBaseUnits must be positive');
    expect(manager.getAuthorization).not.toHaveBeenCalled();
    expect(writer.send).not.toHaveBeenCalled();
  });

  it('reads the per-asset vault balance', async () => {
    const { adapter, vault } = setup(1);

    await expect(
      adapter.balanceOf({ agentId: 'agt_1', asset: ASSET }),
    ).resolves.toBe(5_000_000n);
    expect(vault.balanceOf).toHaveBeenCalledWith(
      ethers.id('agt_1'),
      ethers.getAddress(ASSET),
    );
  });
});
