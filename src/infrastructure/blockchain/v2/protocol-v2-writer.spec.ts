import type { Contract, JsonRpcProvider, Wallet } from 'ethers';
import { ethers } from 'ethers';
import { ChainRevertError, ChainUncertainError } from '../chain.errors';
import { REGISTRY_V2_ABI } from './protocol-v2-abi';
import { ProtocolV2Writer } from './protocol-v2-writer';

const SIGNER = '0x1111111111111111111111111111111111111111';
const REGISTRY = '0x2222222222222222222222222222222222222222';
const ASSET = '0x3333333333333333333333333333333333333333';
const iface = new ethers.Interface(REGISTRY_V2_ABI);

type FnOpts = {
  staticCall?: () => Promise<unknown>;
  call?: () => Promise<unknown>;
};

function writeFn(opts: FnOpts) {
  const fn = jest.fn(
    opts.call ??
      (async () => ({
        hash: '0xtx',
        wait: async () => ({ status: 1, blockNumber: 42 }),
      })),
  );
  return Object.assign(fn, {
    staticCall: jest.fn(opts.staticCall ?? (async () => undefined)),
  });
}

function registryWith(fns: Record<string, unknown>): Contract {
  return {
    interface: iface,
    getAddress: async () => REGISTRY,
    ...fns,
  } as unknown as Contract;
}

function makeWriter(
  provider: Record<string, unknown>,
  receiptTimeoutMs = 2_000,
) {
  return new ProtocolV2Writer({
    provider: provider as unknown as JsonRpcProvider,
    signer: {
      address: SIGNER,
      getAddress: async () => SIGNER,
    } as unknown as Wallet,
    fromBlock: 0,
    receiptTimeoutMs,
  });
}

describe('ProtocolV2Writer', () => {
  it('broadcasts with a pending nonce after a clean staticCall', async () => {
    const provider = {
      getTransactionCount: jest.fn(async () => 7),
    };
    const writer = makeWriter(provider);
    const setAgentStatus = writeFn({});
    const contract = registryWith({ setAgentStatus });

    const result = await writer.send(
      contract,
      'AegoraRegistry',
      'setAgentStatus',
      ['0xagent', 1],
    );

    expect(provider.getTransactionCount).toHaveBeenCalledWith(
      SIGNER,
      'pending',
    );
    expect(setAgentStatus.staticCall).toHaveBeenCalledWith('0xagent', 1);
    expect(setAgentStatus).toHaveBeenCalledWith('0xagent', 1, { nonce: 7 });
    expect(result).toEqual({
      txHash: '0xtx',
      blockNumber: 42,
      alreadyDone: false,
    });
  });

  it('surfaces a custom-error revert from staticCall without broadcasting', async () => {
    const provider = { getTransactionCount: jest.fn(async () => 0) };
    const writer = makeWriter(provider);
    const data = iface.encodeErrorResult('AssetNotAllowed', [ASSET]);
    const registerAgent = writeFn({
      staticCall: async () => {
        throw Object.assign(new Error('execution reverted'), { data });
      },
    });
    const contract = registryWith({ registerAgent });

    await expect(
      writer.send(contract, 'AegoraRegistry', 'registerAgent', []),
    ).rejects.toMatchObject({
      name: 'ChainRevertError',
      reason: 'AssetNotAllowed(address)',
    });
    expect(registerAgent).not.toHaveBeenCalled();
    expect(provider.getTransactionCount).not.toHaveBeenCalled();
  });

  it('treats an ambiguous submission failure as uncertain, not failed', async () => {
    const writer = makeWriter({ getTransactionCount: jest.fn(async () => 0) });
    const registerAgent = writeFn({
      call: async () => {
        throw Object.assign(new Error('socket hang up'), {
          code: 'NETWORK_ERROR',
        });
      },
    });
    const contract = registryWith({ registerAgent });

    await expect(
      writer.send(contract, 'AegoraRegistry', 'registerAgent', []),
    ).rejects.toBeInstanceOf(ChainUncertainError);
  });

  it('reports a mined-but-reverted transaction as a revert', async () => {
    const writer = makeWriter({ getTransactionCount: jest.fn(async () => 0) });
    const registerAgent = writeFn({
      call: async () => ({
        hash: '0xtx',
        wait: async () => {
          throw Object.assign(new Error('CALL_EXCEPTION'), {
            code: 'CALL_EXCEPTION',
            receipt: { status: 0 },
          });
        },
      }),
    });
    const contract = registryWith({ registerAgent });

    await expect(
      writer.send(contract, 'AegoraRegistry', 'registerAgent', []),
    ).rejects.toBeInstanceOf(ChainRevertError);
  });

  it('marks a receipt timeout as uncertain and keeps the tx hash for reconciliation', async () => {
    const writer = makeWriter(
      { getTransactionCount: jest.fn(async () => 0) },
      10,
    );
    const registerAgent = writeFn({
      call: async () => ({
        hash: '0xpending',
        wait: () => new Promise(() => undefined),
      }),
    });
    const contract = registryWith({ registerAgent });

    await expect(
      writer.send(contract, 'AegoraRegistry', 'registerAgent', []),
    ).rejects.toMatchObject({
      name: 'ChainUncertainError',
      txHash: '0xpending',
    });
  });

  it('keeps the queue alive after a failed write', async () => {
    const writer = makeWriter({ getTransactionCount: jest.fn(async () => 0) });
    const failing = writeFn({
      staticCall: async () => {
        throw new Error('execution reverted');
      },
    });
    const ok = writeFn({});
    const contract = registryWith({ failing, ok });

    await expect(
      writer.send(contract, 'AegoraRegistry', 'failing', []),
    ).rejects.toThrow();
    await expect(
      writer.send(contract, 'AegoraRegistry', 'ok', []),
    ).resolves.toMatchObject({ alreadyDone: false });
  });

  it('replays an existing event for an identical, already-applied write', async () => {
    const event = iface.getEvent('ProviderRegistered');
    if (!event) throw new Error('fixture: ProviderRegistered missing');
    const workspaceId = ethers.id('ws_1');
    const providerId = ethers.id('prov_1');
    const payTo = '0x4444444444444444444444444444444444444444';
    const metadataHash = ethers.id('meta');
    const encoded = iface.encodeEventLog(event, [
      workspaceId,
      providerId,
      payTo,
      metadataHash,
    ]);
    const provider = {
      getLogs: jest.fn(async () => [
        {
          topics: encoded.topics,
          data: encoded.data,
          transactionHash: '0xoriginal',
          blockNumber: 5,
        },
      ]),
    };
    const writer = makeWriter(provider);
    const contract = registryWith({});

    const result = await writer.findEvent(
      contract,
      'ProviderRegistered',
      [workspaceId, providerId],
      (args) => String(args.payTo).toLowerCase() === payTo.toLowerCase(),
    );

    expect(result).toEqual({
      txHash: '0xoriginal',
      blockNumber: 5,
      alreadyDone: true,
    });
    expect(provider.getLogs).toHaveBeenCalledWith(
      expect.objectContaining({
        address: REGISTRY,
        fromBlock: 0,
        topics: [event.topicHash, workspaceId, providerId],
      }),
    );
  });

  it('rejects an invalid fromBlock', () => {
    expect(
      () =>
        new ProtocolV2Writer({
          provider: {} as JsonRpcProvider,
          signer: {
            address: SIGNER,
            getAddress: async () => SIGNER,
          } as unknown as Wallet,
          fromBlock: -1,
        }),
    ).toThrow(/fromBlock/);
  });
});
