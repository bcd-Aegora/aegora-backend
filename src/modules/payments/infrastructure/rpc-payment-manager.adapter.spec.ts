import { ErrorCodes } from '../../../app/errors/error-codes';
import {
  ChainRevertError,
  ChainUncertainError,
} from '../../../infrastructure/blockchain/chain.errors';
import { DisabledChainAdapter } from '../../../infrastructure/blockchain/disabled-chain.adapter';
import {
  FAKE_SETTLEMENT_TARGET,
  FakeChainAdapter,
} from '../../../infrastructure/blockchain/fake-chain.adapter';
import type { PaymentManagerAuthorizeInput } from '../ports/payment-manager.port';
import { RpcPaymentManagerAdapter } from './rpc-payment-manager.adapter';

describe('RpcPaymentManagerAdapter', () => {
  const payTo = '0x00000000000000000000000000000000000000a1';
  const policyHash = 'ab'.repeat(32);
  const expiresAt = new Date(Date.now() + 60_000);

  const input: PaymentManagerAuthorizeInput = {
    paymentId: 'prq_1',
    workspaceId: 'ws_1',
    agentId: 'agt_1',
    providerId: 'prov_1',
    network: 'eip155:84532',
    payTo,
    assetAddress: FAKE_SETTLEMENT_TARGET.asset,
    amountBaseUnits: '1000',
    policyHash,
    policyVersion: 1,
    requestFingerprint: 'fp_1',
    approvalRef: null,
    expiresAt,
    requiresApproval: false,
    approvers: [],
    approverSignatures: [],
  };

  async function registeredChain() {
    const chain = new FakeChainAdapter();
    await chain.registerAgent('ws_1', 'agt_1', 'meta');
    await chain.setAgentAssetLimits(
      'agt_1',
      FAKE_SETTLEMENT_TARGET.asset,
      10_000n,
      10_000n,
    );
    await chain.registerProvider('ws_1', 'prov_1', payTo, 'meta');
    await chain.anchorPolicy('agt_1', policyHash, 1n, 0n);
    return chain;
  }

  it('authorizes with the provider id and is then ready for settlement', async () => {
    const chain = await registeredChain();
    const authorize = jest.spyOn(chain, 'authorizePayment');
    const adapter = new RpcPaymentManagerAdapter(chain);

    await adapter.authorize(input);

    expect(authorize).toHaveBeenCalledWith({
      paymentId: 'prq_1',
      workspaceId: 'ws_1',
      agentId: 'agt_1',
      providerId: 'prov_1',
      payTo,
      amountBaseUnits: 1000n,
      policyHash,
      policyVersion: 1n,
      requestFingerprint: 'fp_1',
      approvalRef: `0x${'0'.repeat(64)}`,
      expiresAt: BigInt(Math.floor(expiresAt.getTime() / 1000)),
      requiresApproval: false,
      approvers: [],
      approverSignatures: [],
    });
    await expect(adapter.isReady(input, new Date())).resolves.toBe(true);
  });

  it('accepts an identical retry', async () => {
    const adapter = new RpcPaymentManagerAdapter(await registeredChain());

    await adapter.authorize(input);

    await expect(adapter.authorize(input)).resolves.toBeUndefined();
  });

  it('leaves consumption to the vault', async () => {
    const chain = await registeredChain();
    const execute = jest.spyOn(chain, 'executePayment');
    const adapter = new RpcPaymentManagerAdapter(chain);
    await adapter.authorize(input);

    await adapter.consume(input, new Date());

    expect(execute).not.toHaveBeenCalled();
    await expect(chain.getAuthorization('prq_1')).resolves.toMatchObject({
      status: 1,
    });
  });

  it('explains how to fix a payment that is not set up on chain', async () => {
    const adapter = new RpcPaymentManagerAdapter(new FakeChainAdapter());

    await expect(adapter.authorize(input)).rejects.toMatchObject({
      code: ErrorCodes.PAYMENT_MANAGER_DENIED,
      message: expect.stringMatching(
        /agent not active.*npm run chain:setup -- prq_1/,
      ),
    });
  });

  it('refuses an asset the vault cannot pay, before writing anything', async () => {
    const chain = await registeredChain();
    const authorize = jest.spyOn(chain, 'authorizePayment');
    const adapter = new RpcPaymentManagerAdapter(chain);

    await expect(
      adapter.authorize({
        ...input,
        assetAddress: '0x00000000000000000000000000000000000000b2',
      }),
    ).rejects.toMatchObject({ code: ErrorCodes.PAYMENT_MANAGER_MISMATCH });
    expect(authorize).not.toHaveBeenCalled();
  });

  it('refuses a request for another network on a real chain', async () => {
    const chain = await registeredChain();
    jest.spyOn(chain, 'getSettlementTarget').mockResolvedValue({
      chainId: 8453,
      asset: FAKE_SETTLEMENT_TARGET.asset,
    });
    const authorize = jest.spyOn(chain, 'authorizePayment');
    const adapter = new RpcPaymentManagerAdapter(chain);

    await expect(adapter.authorize(input)).rejects.toMatchObject({
      code: ErrorCodes.PAYMENT_MANAGER_MISMATCH,
    });
    expect(authorize).not.toHaveBeenCalled();
  });

  it('fails closed with a clear message when the chain is disabled', async () => {
    const adapter = new RpcPaymentManagerAdapter(new DisabledChainAdapter());

    await expect(adapter.authorize(input)).rejects.toMatchObject({
      code: ErrorCodes.PAYMENT_MANAGER_DENIED,
      message: expect.stringContaining('CHAIN_ADAPTER=ethers'),
    });
  });

  it.each([
    ['PaymentManager: paymentId used', ErrorCodes.PAYMENT_MANAGER_REPLAY],
    ['PaymentManager: already expired', ErrorCodes.PAYMENT_MANAGER_EXPIRED],
  ])('maps the revert "%s"', async (reason, code) => {
    const chain = await registeredChain();
    jest
      .spyOn(chain, 'authorizePayment')
      .mockRejectedValue(
        new ChainRevertError(reason, 'AegoraPaymentManager', 'authorize'),
      );

    await expect(
      new RpcPaymentManagerAdapter(chain).authorize(input),
    ).rejects.toMatchObject({ code });
  });

  it('says nothing was paid when the authorization outcome is unknown', async () => {
    const chain = await registeredChain();
    jest
      .spyOn(chain, 'authorizePayment')
      .mockRejectedValue(new ChainUncertainError('Receipt timeout'));

    await expect(
      new RpcPaymentManagerAdapter(chain).authorize(input),
    ).rejects.toMatchObject({
      httpStatus: 502,
      message: expect.stringContaining('nothing was paid'),
    });
  });
});
