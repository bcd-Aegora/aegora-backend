import { ConfigService } from '@nestjs/config';
import { ethers } from 'ethers';
import {
  createChainProvider,
  EthersChainAdapter,
} from './ethers-chain.adapter';
import { ChainRevertError, ChainUncertainError } from './chain.errors';
import type { EntityStatus } from './chain.port';

const TX_HASH = `0x${'1'.repeat(64)}`;

function createAdapter(): EthersChainAdapter {
  return new EthersChainAdapter({
    get: () => undefined,
  } as unknown as ConfigService);
}

function successfulTransaction() {
  return {
    hash: TX_HASH,
    wait: jest.fn().mockResolvedValue({ status: 1, blockNumber: 12 }),
  };
}

describe('EthersChainAdapter', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('maps None and every valid Registry entity status', () => {
    const adapter = createAdapter();
    const contractStatus = (
      adapter as unknown as {
        contractStatus(status: bigint | number): EntityStatus;
      }
    ).contractStatus.bind(adapter);

    expect(contractStatus(0)).toBe('NONE');
    expect(contractStatus(1)).toBe('ACTIVE');
    expect(contractStatus(2)).toBe('PAUSED');
    expect(contractStatus(3)).toBe('REVOKED');
  });

  it('rejects unknown Registry entity statuses', () => {
    const adapter = createAdapter();
    const contractStatus = (
      adapter as unknown as {
        contractStatus(status: bigint | number): EntityStatus;
      }
    ).contractStatus.bind(adapter);

    expect(() => contractStatus(4)).toThrow(ChainRevertError);
  });

  it('maps a mocked contract custom error to ChainRevertError', async () => {
    const adapter = createAdapter();
    const contractInterface = new ethers.Interface(['error PolicyFailure()']);
    const revokePolicy = Object.assign(jest.fn(), {
      staticCall: jest.fn().mockRejectedValue({
        data: contractInterface.encodeErrorResult('PolicyFailure'),
      }),
    });
    Object.assign(adapter, {
      registry: {
        interface: contractInterface,
        getPolicy: jest.fn().mockResolvedValue({
          exists: true,
          revoked: false,
        }),
        revokePolicy,
      },
      operator: { getNonce: jest.fn() },
    });

    await expect(adapter.revokePolicy('policy-agent')).rejects.toMatchObject({
      name: 'ChainRevertError',
      reason: 'PolicyFailure()',
      functionName: 'revokePolicy',
    });
  });

  it('creates a provider with request caching disabled', () => {
    const Provider = jest.fn(() => ({}) as ethers.JsonRpcProvider);

    createChainProvider(
      'http://localhost:8545',
      Provider as unknown as typeof ethers.JsonRpcProvider,
    );

    expect(Provider).toHaveBeenCalledWith('http://localhost:8545', undefined, {
      cacheTimeout: -1,
    });
  });

  it('re-reads the pending nonce after a failed transaction submission', async () => {
    const adapter = createAdapter();
    const send = jest
      .fn()
      .mockRejectedValueOnce(new Error('submission failed'))
      .mockResolvedValueOnce(successfulTransaction());
    const registerAgent = Object.assign(send, {
      staticCall: jest.fn().mockResolvedValue(undefined),
    });
    const provider = {
      getTransactionCount: jest
        .fn()
        .mockResolvedValueOnce(9)
        .mockResolvedValueOnce(9),
    };
    Object.assign(adapter, {
      registry: {
        getAgent: jest.fn().mockResolvedValue({ status: 0 }),
        registerAgent,
      },
      operator: { address: '0x0000000000000000000000000000000000000001' },
      provider,
    });

    await expect(
      adapter.registerAgent('agent', 100n, ethers.ZeroHash),
    ).rejects.toBeInstanceOf(ChainRevertError);
    await expect(
      adapter.registerAgent('agent', 100n, ethers.ZeroHash),
    ).resolves.toMatchObject({ txHash: TX_HASH, alreadyDone: false });

    expect(provider.getTransactionCount).toHaveBeenNthCalledWith(
      1,
      '0x0000000000000000000000000000000000000001',
      'pending',
    );
    expect(provider.getTransactionCount).toHaveBeenNthCalledWith(
      2,
      '0x0000000000000000000000000000000000000001',
      'pending',
    );
    expect(provider.getTransactionCount).toHaveBeenCalledTimes(2);
    expect(send.mock.calls.map((args) => args[args.length - 1])).toEqual([
      { nonce: 9 },
      { nonce: 9 },
    ]);
  });

  function adapterSending(send: jest.Mock): EthersChainAdapter {
    const adapter = createAdapter();
    Object.assign(adapter, {
      registry: {
        getAgent: jest.fn().mockResolvedValue({ status: 0 }),
        registerAgent: Object.assign(send, {
          staticCall: jest.fn().mockResolvedValue(undefined),
        }),
      },
      operator: { address: '0x0000000000000000000000000000000000000001' },
      provider: { getTransactionCount: jest.fn().mockResolvedValue(0) },
    });
    return adapter;
  }
  const register = (adapter: EthersChainAdapter) =>
    adapter.registerAgent('agent', 100n, ethers.ZeroHash);

  it.each(['TIMEOUT', 'NETWORK_ERROR', 'SERVER_ERROR', 'ECONNRESET'])(
    'treats a %s while submitting as an unknown outcome',
    async (code) => {
      const adapter = adapterSending(
        jest.fn().mockRejectedValue(Object.assign(new Error('lost'), { code })),
      );

      await expect(register(adapter)).rejects.toBeInstanceOf(
        ChainUncertainError,
      );
    },
  );

  it('treats a mined, reverted transaction as a revert', async () => {
    const adapter = adapterSending(
      jest.fn().mockResolvedValue({
        hash: TX_HASH,
        wait: jest.fn().mockRejectedValue({
          code: 'CALL_EXCEPTION',
          receipt: { status: 0 },
        }),
      }),
    );

    await expect(register(adapter)).rejects.toBeInstanceOf(ChainRevertError);
  });

  it('treats a lost receipt as an unknown outcome', async () => {
    const adapter = adapterSending(
      jest.fn().mockResolvedValue({
        hash: TX_HASH,
        wait: jest.fn().mockRejectedValue({ code: 'NETWORK_ERROR' }),
      }),
    );

    await expect(register(adapter)).rejects.toMatchObject({ txHash: TX_HASH });
  });

  it('clears the bounded receipt timeout after a successful wait', async () => {
    jest.useFakeTimers();
    const adapter = createAdapter();
    const registerAgent = Object.assign(
      jest.fn().mockResolvedValue(successfulTransaction()),
      { staticCall: jest.fn().mockResolvedValue(undefined) },
    );
    Object.assign(adapter, {
      registry: {
        getAgent: jest.fn().mockResolvedValue({ status: 0 }),
        registerAgent,
      },
      operator: { address: '0x0000000000000000000000000000000000000001' },
      provider: { getTransactionCount: jest.fn().mockResolvedValue(0) },
    });

    await adapter.registerAgent('agent', 100n, ethers.ZeroHash);
    expect(jest.getTimerCount()).toBe(0);
  });
});
