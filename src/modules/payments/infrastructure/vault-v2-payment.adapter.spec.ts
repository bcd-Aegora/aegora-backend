import type { ConfigService } from '@nestjs/config';
import { ethers, type Contract } from 'ethers';
import {
  ChainRevertError,
  ChainUncertainError,
} from '../../../infrastructure/blockchain/chain.errors';
import { PaymentManagerV2Adapter } from '../../../infrastructure/blockchain/v2/payment-manager-v2.adapter';
import type { PaymentV2Adapters } from '../../../infrastructure/blockchain/v2/payment-v2.factory';
import type { ProtocolV2Writer } from '../../../infrastructure/blockchain/v2/protocol-v2-writer';
import { SpendVaultV2Adapter } from '../../../infrastructure/blockchain/v2/spend-vault-v2.adapter';
import type { PaymentExecuteInput } from '../ports/payment.port';
import { InMemoryPaymentAuthorizationRepository } from './in-memory-payment-authorization.repository';
import { PaymentV2Gateway } from './payment-v2.gateway';
import { VaultV2PaymentAdapter } from './vault-v2-payment.adapter';

const PAYTO = '0x00000000000000000000000000000000000000a1';
const ASSET = '0x00000000000000000000000000000000000000b2';
const POLICY = 'ab'.repeat(32);

/**
 * A small in-memory chain behind the real SpendVault and PaymentManager adapters. The writer
 * applies the transfer and consumption atomically, the way one `executePayment` transaction does.
 */
function fakeChain(options: { balance?: bigint; now?: bigint } = {}) {
  const state = {
    balance: options.balance ?? 5_000n,
    now: options.now ?? 1_000n,
    authorized: true,
    revoked: false,
    expiresAt: 1_900_000_000n,
    executed: null as null | { txHash: string; payTo: string; amount: bigint },
    txCounter: 0,
    sends: 0,
  };
  const manager = {
    getAuthorization: jest.fn(async () => ({
      status: state.revoked ? 3 : state.executed ? 2 : state.authorized ? 1 : 0,
      agentId: ethers.id('agt_1'),
      payTo: PAYTO,
      asset: ASSET,
      amountBaseUnits: 1000n,
      expiresAt: state.expiresAt,
      approverCount: 0,
    })),
  };
  const writer = {
    send: jest.fn(async () => {
      state.sends += 1;
      if (state.executed) {
        throw new ChainRevertError(
          'AuthorizationAlreadyConsumed',
          'AegoraSpendVault',
          'executePayment',
        );
      }
      if (state.balance < 1000n) {
        throw new ChainRevertError(
          'InsufficientBalance',
          'AegoraSpendVault',
          'executePayment',
        );
      }
      state.balance -= 1000n;
      state.txCounter += 1;
      const txHash = ethers.zeroPadValue(ethers.toBeHex(state.txCounter), 32);
      state.executed = { txHash, payTo: PAYTO, amount: 1000n };
      return { txHash, blockNumber: 10, alreadyDone: false };
    }),
    findEvent: jest.fn(
      async (
        _contract: Contract,
        _eventName: string,
        _topics: string[],
        matches: (args: ethers.Result) => boolean,
      ) => {
        const hit = state.executed;
        const matched =
          hit !== null &&
          matches({
            payTo: hit.payTo,
            amount: hit.amount,
          } as unknown as ethers.Result);
        return {
          txHash: matched && hit ? hit.txHash : null,
          blockNumber: matched ? 10 : 0,
          alreadyDone: true,
        };
      },
    ),
  };
  const vault = new SpendVaultV2Adapter(
    {} as Contract,
    manager as unknown as Contract,
    writer as unknown as ProtocolV2Writer,
  );
  const paymentManager = new PaymentManagerV2Adapter(
    manager as unknown as Contract,
    writer as unknown as ProtocolV2Writer,
    { chainId: 31337 },
  );
  const adapters: PaymentV2Adapters = {
    manager: paymentManager,
    vault,
    latestBlockTimestamp: jest.fn(async () => state.now),
  };
  return { state, adapters, writer, manager };
}

async function setup(
  options: { balance?: bigint; now?: bigint; failGateway?: boolean } = {},
) {
  const chain = fakeChain(options);
  const gateway = options.failGateway
    ? new PaymentV2Gateway({ get: () => undefined } as unknown as ConfigService)
    : new PaymentV2Gateway({} as ConfigService);
  if (!options.failGateway) {
    gateway.useAdapters(chain.adapters);
  }

  const authorizations = new InMemoryPaymentAuthorizationRepository();
  const expiresAt = new Date(1_900_000_000_000);
  const bound = {
    paymentRequestId: 'prq_1',
    workspaceId: 'ws_1',
    agentId: 'agt_1',
    amountBaseUnits: '1000',
    asset: 'USDC',
    network: 'eip155:84532',
    providerId: 'prov_1',
  };
  const authorization = await authorizations.authorize({
    ...bound,
    policyVersion: 1,
    policyHash: POLICY,
    approvalId: null,
    expiresAt,
  });
  const input: PaymentExecuteInput = {
    ...bound,
    authorizationId: authorization.id,
    category: null,
    payTo: PAYTO,
    assetAddress: ASSET,
    now: new Date(1_000_000),
  };
  return {
    ...chain,
    input,
    adapter: new VaultV2PaymentAdapter(gateway, authorizations),
  };
}

describe('VaultV2PaymentAdapter.execute', () => {
  it('pays from the per-asset vault balance and records the transaction hash', async () => {
    const { adapter, input, state } = await setup();

    const result = await adapter.execute(input);

    expect(result.outcome).toBe('SETTLED');
    expect(result.settlementReference).toMatch(/^0x[a-f0-9]{64}$/);
    expect(state.balance).toBe(4_000n);
  });

  it('does not pay twice when the payment is retried after success', async () => {
    const { adapter, input, state } = await setup();
    const first = await adapter.execute(input);

    const second = await adapter.execute(input);

    expect(second).toEqual(first);
    expect(state.balance).toBe(4_000n);
    expect(state.sends).toBe(1);
  });

  it('reports FAILED with the reason when the vault rejects the payment', async () => {
    const { adapter, input, state } = await setup({ balance: 10n });

    const result = await adapter.execute(input);

    expect(result).toEqual({
      outcome: 'FAILED',
      settlementReference: null,
      failureDetail: 'SpendVault rejected the payment: InsufficientBalance',
    });
    expect(state.balance).toBe(10n);
  });

  it('fails without any chain call when no asset address was resolved', async () => {
    const { adapter, input, state } = await setup();

    const result = await adapter.execute({ ...input, assetAddress: undefined });

    expect(result.outcome).toBe('FAILED');
    expect(result.failureDetail).toContain('No settlement asset address');
    expect(state.sends).toBe(0);
  });

  it('reports UNKNOWN and keeps the transaction hash when no receipt arrives', async () => {
    const { adapter, input, writer } = await setup();
    const txHash = `0x${'c'.repeat(64)}`;
    writer.send.mockRejectedValueOnce(
      new ChainUncertainError('Receipt timeout', txHash),
    );

    await expect(adapter.execute(input)).resolves.toMatchObject({
      outcome: 'UNKNOWN',
      settlementReference: txHash,
    });
  });

  it('reports UNKNOWN for any unexpected chain error', async () => {
    const { adapter, input, writer } = await setup();
    writer.send.mockRejectedValueOnce(new Error('socket hang up'));

    await expect(adapter.execute(input)).resolves.toMatchObject({
      outcome: 'UNKNOWN',
    });
  });

  it('settles when another attempt paid while this one was rejected', async () => {
    const { adapter, input, writer, state } = await setup();
    const realSend = writer.send.getMockImplementation();
    writer.send.mockImplementationOnce(async () => {
      await realSend?.();
      throw new ChainRevertError(
        'Transaction reverted',
        'AegoraSpendVault',
        'executePayment',
      );
    });

    await expect(adapter.execute(input)).resolves.toMatchObject({
      outcome: 'SETTLED',
    });
    expect(state.balance).toBe(4_000n);
  });

  it('reports UNKNOWN when a rejection cannot be checked against the chain', async () => {
    const { adapter, input, manager, writer } = await setup({ balance: 10n });
    writer.send.mockRejectedValueOnce(
      new ChainRevertError(
        'Transaction reverted',
        'AegoraSpendVault',
        'executePayment',
      ),
    );
    // Call 1 is the consumed check before sending; call 2 is the lookup after the revert.
    const realGetAuthorization =
      manager.getAuthorization.getMockImplementation()!;
    manager.getAuthorization
      .mockImplementationOnce(realGetAuthorization)
      .mockRejectedValueOnce(new Error('RPC unavailable'));

    await expect(adapter.execute(input)).resolves.toMatchObject({
      outcome: 'UNKNOWN',
    });
    expect(manager.getAuthorization).toHaveBeenCalledTimes(2);
  });

  it('reports UNKNOWN, not FAILED, when the deployment config cannot be loaded', async () => {
    const { adapter, input } = await setup({ failGateway: true });

    const result = await adapter.execute(input);

    expect(result.outcome).toBe('UNKNOWN');
  });
});

describe('VaultV2PaymentAdapter.findOutcome', () => {
  it('finds a consumed authorization without sending another transfer', async () => {
    const { adapter, input, state, writer } = await setup();
    await adapter.execute(input);
    writer.send.mockClear();

    const outcome = await adapter.findOutcome({
      paymentRequestId: 'prq_1',
      agentId: 'agt_1',
      amountBaseUnits: '1000',
    });

    expect(outcome.outcome).toBe('SETTLED');
    expect(writer.send).not.toHaveBeenCalled();
    expect(state.balance).toBe(4_000n);
  });

  it('reports FAILED for a revoked authorization that was never paid', async () => {
    const { adapter, state } = await setup();
    state.revoked = true;

    await expect(
      adapter.findOutcome({
        paymentRequestId: 'prq_1',
        agentId: 'agt_1',
        amountBaseUnits: '1000',
      }),
    ).resolves.toMatchObject({
      outcome: 'FAILED',
      failureDetail: 'The authorization was revoked on chain before payment',
    });
  });

  it('reports FAILED once the chain clock has passed an unused authorization expiry', async () => {
    const { adapter, state } = await setup({ now: 2_000_000_000n });

    await expect(
      adapter.findOutcome({
        paymentRequestId: 'prq_1',
        agentId: 'agt_1',
        amountBaseUnits: '1000',
      }),
    ).resolves.toMatchObject({
      outcome: 'FAILED',
      failureDetail: 'The authorization expired on chain without payment',
    });
    expect(state.sends).toBe(0);
  });

  it('stays UNKNOWN while an unused authorization can still be consumed', async () => {
    const { adapter } = await setup({ now: 1_000n });

    await expect(
      adapter.findOutcome({
        paymentRequestId: 'prq_1',
        agentId: 'agt_1',
        amountBaseUnits: '1000',
      }),
    ).resolves.toMatchObject({ outcome: 'UNKNOWN' });
  });

  it('stays UNKNOWN when the chain cannot be read', async () => {
    const { adapter, manager } = await setup();
    manager.getAuthorization.mockRejectedValueOnce(
      new Error('RPC unavailable'),
    );

    await expect(
      adapter.findOutcome({
        paymentRequestId: 'prq_1',
        agentId: 'agt_1',
        amountBaseUnits: '1000',
      }),
    ).resolves.toMatchObject({ outcome: 'UNKNOWN' });
  });
});
