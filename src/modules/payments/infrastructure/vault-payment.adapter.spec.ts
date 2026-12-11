import {
  ChainRevertError,
  ChainUncertainError,
} from '../../../infrastructure/blockchain/chain.errors';
import {
  FAKE_SETTLEMENT_TARGET,
  FakeChainAdapter,
} from '../../../infrastructure/blockchain/fake-chain.adapter';
import type { PaymentExecuteInput } from '../ports/payment.port';
import { InMemoryPaymentAuthorizationRepository } from './in-memory-payment-authorization.repository';
import { VaultPaymentAdapter } from './vault-payment.adapter';

describe('VaultPaymentAdapter', () => {
  const payTo = '0x00000000000000000000000000000000000000a1';
  const policyHash = 'ab'.repeat(32);
  const expiresAt = new Date(Date.now() + 60_000);

  async function setUp(options: { funds?: bigint } = {}) {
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
    chain.setDailyLimitForTest('agt_1', 10_000n);
    chain.fundVault('agt_1', options.funds ?? 5_000n);
    await chain.authorizePayment({
      paymentId: 'prq_1',
      workspaceId: 'ws_1',
      agentId: 'agt_1',
      providerId: 'prov_1',
      payTo,
      amountBaseUnits: 1_000n,
      policyHash,
      policyVersion: 1n,
      requestFingerprint: 'fp_1',
      approvalRef: `0x${'0'.repeat(64)}`,
      expiresAt: BigInt(Math.floor(expiresAt.getTime() / 1000)),
      requiresApproval: false,
      approvers: [],
      approverSignatures: [],
    });

    const authorizations = new InMemoryPaymentAuthorizationRepository();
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
      policyHash,
      approvalId: null,
      expiresAt,
    });
    const input: PaymentExecuteInput = {
      ...bound,
      authorizationId: authorization.id,
      category: null,
      payTo,
    };
    return {
      chain,
      input,
      adapter: new VaultPaymentAdapter(chain, authorizations),
    };
  }

  it('pays from the vault and records the transaction hash', async () => {
    const { chain, input, adapter } = await setUp();

    const result = await adapter.execute(input);

    expect(result.outcome).toBe('SETTLED');
    expect(result.settlementReference).toMatch(/^0x[a-f0-9]{64}$/);
    await expect(chain.getVaultBalance('agt_1')).resolves.toBe(4_000n);
  });

  it('does not pay twice when the payment was already executed', async () => {
    const { chain, input, adapter } = await setUp();
    const first = await adapter.execute(input);

    const second = await adapter.execute(input);

    expect(second).toEqual(first);
    await expect(chain.getVaultBalance('agt_1')).resolves.toBe(4_000n);
  });

  it('reports FAILED with the reason when the vault rejects the payment', async () => {
    const { chain, input, adapter } = await setUp({ funds: 10n });

    const result = await adapter.execute(input);

    expect(result).toEqual({
      outcome: 'FAILED',
      settlementReference: null,
      failureDetail: 'SpendVault rejected the payment: InsufficientBalance',
    });
    await expect(chain.getVaultBalance('agt_1')).resolves.toBe(10n);
  });

  it('reports UNKNOWN, keeping the transaction hash, when no receipt arrives', async () => {
    const { chain, input, adapter } = await setUp();
    const txHash = `0x${'c'.repeat(64)}`;
    jest
      .spyOn(chain, 'executePayment')
      .mockRejectedValue(new ChainUncertainError('Receipt timeout', txHash));

    await expect(adapter.execute(input)).resolves.toMatchObject({
      outcome: 'UNKNOWN',
      settlementReference: txHash,
    });
  });

  it('reports UNKNOWN for any unexpected chain error', async () => {
    const { chain, input, adapter } = await setUp();
    jest
      .spyOn(chain, 'executePayment')
      .mockRejectedValue(new Error('socket hang up'));

    await expect(adapter.execute(input)).resolves.toMatchObject({
      outcome: 'UNKNOWN',
    });
  });

  it('settles when another attempt paid while this one was rejected', async () => {
    const { chain, input, adapter } = await setUp();
    const pay = chain.executePayment.bind(chain);
    jest
      .spyOn(chain, 'executePayment')
      .mockImplementationOnce(async (...args) => {
        await pay(...args); // the competing attempt lands first
        throw new ChainRevertError(
          'Transaction reverted',
          'AegoraSpendVault',
          'executePayment',
        );
      });

    await expect(adapter.execute(input)).resolves.toMatchObject({
      outcome: 'SETTLED',
    });
    await expect(chain.getVaultBalance('agt_1')).resolves.toBe(4_000n);
  });

  it('reports UNKNOWN when a rejection cannot be checked against the chain', async () => {
    const { chain, input, adapter } = await setUp({ funds: 10n });
    jest
      .spyOn(chain, 'getAuthorization')
      .mockRejectedValue(new Error('RPC unavailable'));

    await expect(adapter.execute(input)).resolves.toMatchObject({
      outcome: 'UNKNOWN',
    });
  });
});
