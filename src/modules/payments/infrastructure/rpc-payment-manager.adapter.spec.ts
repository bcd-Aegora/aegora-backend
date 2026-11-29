import { ConfigService } from '@nestjs/config';
import { id } from 'ethers';
import { ErrorCodes } from '../../../app/errors/error-codes';
import { RpcPaymentManagerAdapter } from './rpc-payment-manager.adapter';

describe('RpcPaymentManagerAdapter', () => {
  const payTo = '0x00000000000000000000000000000000000000a1';
  const asset = '0x00000000000000000000000000000000000000b2';
  const now = new Date('2026-11-12T03:00:00.000Z');

  function makeAdapter(overrides: Record<string, string | undefined> = {}) {
    const config = {
      get: (key: string) => overrides[key],
    } as unknown as ConfigService;
    return new RpcPaymentManagerAdapter(config);
  }

  it('fails closed when RPC config is missing', async () => {
    const adapter = makeAdapter({});
    await expect(
      adapter.authorize({
        paymentId: 'nonce-1',
        agentId: 'agt_1',
        payTo,
        assetAddress: asset,
        amountBaseUnits: '1000',
        policyHash: 'hash',
        policyVersion: 1,
        approvalRef: null,
        expiresAt: new Date(now.getTime() + 60_000),
        now,
      }),
    ).rejects.toMatchObject({
      code: ErrorCodes.PAYMENT_MANAGER_DENIED,
    });
  });

  it('authorize → isReady → consume via injected handles', async () => {
    const adapter = makeAdapter({
      BLOCKCHAIN_RPC_URL: 'http://127.0.0.1:8545',
      AEGORA_PAYMENT_MANAGER_ADDRESS: payTo,
      PAYMENT_AUTHORIZER_PRIVATE_KEY:
        '0x1111111111111111111111111111111111111111111111111111111111111111',
    });

    const authorize = jest.fn(async () => ({ wait: async () => ({}) }));
    const consume = jest.fn(async () => ({ wait: async () => ({}) }));
    const isReadyForSettlement = jest.fn(async () => true);

    adapter.useHandles({
      reader: { isReadyForSettlement },
      authorizer: { authorize },
      settler: { consume },
    });

    await adapter.authorize({
      paymentId: 'nonce-1',
      agentId: 'agt_1',
      payTo,
      assetAddress: asset,
      amountBaseUnits: '1000',
      policyHash: 'hash',
      policyVersion: 1,
      approvalRef: null,
      expiresAt: new Date(now.getTime() + 60_000),
      now,
    });

    expect(authorize).toHaveBeenCalledWith(
      id('nonce-1'),
      id('agt_1'),
      payTo,
      asset,
      1000n,
      id('hash'),
      1n,
      expect.any(String),
      expect.any(BigInt),
    );

    await expect(
      adapter.isReady(
        {
          paymentId: 'nonce-1',
          agentId: 'agt_1',
          payTo,
          assetAddress: asset,
          amountBaseUnits: '1000',
        },
        now,
      ),
    ).resolves.toBe(true);

    await adapter.consume(
      {
        paymentId: 'nonce-1',
        agentId: 'agt_1',
        payTo,
        assetAddress: asset,
        amountBaseUnits: '1000',
      },
      now,
    );
    expect(consume).toHaveBeenCalled();
  });

  it('maps paymentId used reverts to PAYMENT_MANAGER_REPLAY', async () => {
    const adapter = makeAdapter({
      BLOCKCHAIN_RPC_URL: 'http://127.0.0.1:8545',
      AEGORA_PAYMENT_MANAGER_ADDRESS: payTo,
      PAYMENT_AUTHORIZER_PRIVATE_KEY:
        '0x1111111111111111111111111111111111111111111111111111111111111111',
    });
    adapter.useHandles({
      reader: { isReadyForSettlement: async () => false },
      authorizer: {
        authorize: async () => {
          throw new Error('PaymentManager: paymentId used');
        },
      },
      settler: { consume: async () => ({ wait: async () => ({}) }) },
    });

    await expect(
      adapter.authorize({
        paymentId: 'nonce-1',
        agentId: 'agt_1',
        payTo,
        assetAddress: asset,
        amountBaseUnits: '1000',
        policyHash: 'hash',
        policyVersion: 1,
        approvalRef: null,
        expiresAt: new Date(now.getTime() + 60_000),
        now,
      }),
    ).rejects.toMatchObject({ code: ErrorCodes.PAYMENT_MANAGER_REPLAY });
  });
});
