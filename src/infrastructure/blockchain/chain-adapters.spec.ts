import { validateEnv } from '../../app/config/validate-env';
import { DisabledChainAdapter } from './disabled-chain.adapter';
import { FakeChainAdapter } from './fake-chain.adapter';
import { ChainDisabledError, ChainRevertError } from './chain.errors';
import { FAKE_SETTLEMENT_TARGET } from './fake-chain.adapter';

describe('chain adapters', () => {
  it('disabled adapter throws ChainDisabledError on every call', async () => {
    const adapter = new DisabledChainAdapter();
    await expect(adapter.registerAgent()).rejects.toBeInstanceOf(
      ChainDisabledError,
    );
  });

  it('fake adapter prevents replay', async () => {
    const adapter = new FakeChainAdapter();
    await adapter.registerAgent('ws', 'agent', '0xmeta');
    await adapter.setAgentAssetLimits(
      'agent',
      FAKE_SETTLEMENT_TARGET.asset,
      100n,
      50n,
    );
    await adapter.registerProvider(
      'ws',
      'provider',
      '0x0000000000000000000000000000000000000001',
      '0xmeta',
    );
    await adapter.anchorPolicy('agent', 'ab'.repeat(32), 1n, 0n);
    const payment = {
      paymentId: 'payment',
      workspaceId: 'ws',
      agentId: 'agent',
      providerId: 'provider',
      payTo: '0x0000000000000000000000000000000000000001',
      amountBaseUnits: 10n,
      policyHash: 'ab'.repeat(32),
      policyVersion: 1n,
      requestFingerprint: 'fp',
      approvalRef: '0x' + '0'.repeat(64),
      expiresAt: 4100000000n,
      requiresApproval: false,
      approvers: [],
      approverSignatures: [],
    };
    await expect(adapter.authorizePayment(payment)).resolves.toBeDefined();
    await expect(adapter.authorizePayment(payment)).resolves.toMatchObject({
      alreadyDone: true,
    });
  });

  it('fake adapter enforces active status and replay', async () => {
    const adapter = new FakeChainAdapter();
    await expect(
      adapter.authorizePayment({
        paymentId: 'missing',
        workspaceId: 'ws',
        agentId: 'missing',
        providerId: 'missing',
        payTo: '0x0000000000000000000000000000000000000001',
        amountBaseUnits: 1n,
        policyHash: 'ab'.repeat(32),
        policyVersion: 1n,
        requestFingerprint: 'fp',
        approvalRef: '0x' + '0'.repeat(64),
        expiresAt: 4100000000n,
        requiresApproval: false,
        approvers: [],
        approverSignatures: [],
      }),
    ).rejects.toBeInstanceOf(ChainRevertError);
  });

  it('fake adapter supports policy revocation and expiry', async () => {
    const adapter = new FakeChainAdapter();
    await adapter.registerAgent('ws', 'policy-agent', '0xmeta');
    await adapter.anchorPolicy('policy-agent', 'ab'.repeat(32), 1n, 0n);

    await expect(adapter.isPolicyActive('policy-agent')).resolves.toBe(true);
    await expect(
      adapter.setPolicyExpiry(
        'policy-agent',
        BigInt(Math.floor(Date.now() / 1000) - 1),
      ),
    ).rejects.toBeInstanceOf(ChainRevertError);
    await adapter.setPolicyExpiry(
      'policy-agent',
      BigInt(Math.floor(Date.now() / 1000) + 60),
    );
    await expect(adapter.isPolicyActive('policy-agent')).resolves.toBe(true);

    await adapter.revokePolicy('policy-agent');
    await expect(adapter.revokePolicy('policy-agent')).resolves.toMatchObject({
      txHash: null,
      alreadyDone: true,
    });
    await expect(adapter.isPolicyActive('policy-agent')).resolves.toBe(false);
  });

  it('fake adapter anchors and reads receipts idempotently', async () => {
    const adapter = new FakeChainAdapter();
    const receiptKey = 'payment-request-1';
    const receiptHash = `0x${'1'.repeat(64)}`;

    const first = await adapter.anchorReceipt(receiptKey, receiptHash);
    expect(first).toMatchObject({ txHash: null, alreadyDone: false });
    await expect(adapter.receiptExists(receiptKey)).resolves.toBe(true);
    await expect(adapter.getReceipt(receiptKey)).resolves.toMatchObject({
      receiptHash,
    });
    await expect(
      adapter.anchorReceipt(receiptKey, receiptHash),
    ).resolves.toMatchObject({ txHash: null, alreadyDone: true });
    await expect(
      adapter.anchorReceipt(receiptKey, `0x${'2'.repeat(64)}`),
    ).rejects.toBeInstanceOf(ChainRevertError);
  });

  it('fake adapter exposes Vault revocation as a read-only query', async () => {
    const adapter = new FakeChainAdapter();
    await expect(adapter.isVaultAgentRevoked('agent')).resolves.toBe(false);
  });
});

describe('ethers chain config validation', () => {
  const base = { NODE_ENV: 'test', CHAIN_ADAPTER: 'ethers' };

  it('rejects paying through both the vault and x402', () => {
    expect(() =>
      validateEnv({
        NODE_ENV: 'test',
        PAYMENT_MANAGER_MODE: 'rpc',
        PAYMENT_ADAPTER: 'x402',
      }),
    ).toThrow(/cannot be combined/);
    expect(() =>
      validateEnv({ NODE_ENV: 'test', PAYMENT_MANAGER_MODE: 'rpc' }),
    ).not.toThrow();
  });

  it('rejects missing RPC URL', () => {
    expect(() =>
      validateEnv({
        ...base,
        CHAIN_ID: '31337',
        AEGORA_DEPLOYMENT_MANIFEST_PATH: 'x',
        OPERATOR_PRIVATE_KEY: '1',
        SETTLEMENT_SIGNER_PRIVATE_KEY: '2',
      }),
    ).toThrow('missing ethers chain config');
  });

  it('rejects missing manifest', () => {
    expect(() =>
      validateEnv({
        ...base,
        BLOCKCHAIN_RPC_URL: 'http://127.0.0.1:8545',
        CHAIN_ID: '31337',
        OPERATOR_PRIVATE_KEY: '1',
        SETTLEMENT_SIGNER_PRIVATE_KEY: '2',
      }),
    ).toThrow('missing ethers chain config');
  });

  it('rejects equal signer keys', () => {
    expect(() =>
      validateEnv({
        ...base,
        BLOCKCHAIN_RPC_URL: 'http://127.0.0.1:8545',
        CHAIN_ID: '31337',
        AEGORA_DEPLOYMENT_MANIFEST_PATH: 'x',
        OPERATOR_PRIVATE_KEY: 'same',
        SETTLEMENT_SIGNER_PRIVATE_KEY: 'same',
      }),
    ).toThrow('must differ');
  });

  it('rejects a payment authorizer key shared with another backend signer', () => {
    expect(() =>
      validateEnv({
        ...base,
        BLOCKCHAIN_RPC_URL: 'http://127.0.0.1:8545',
        CHAIN_ID: '31337',
        AEGORA_DEPLOYMENT_MANIFEST_PATH: 'x',
        OPERATOR_PRIVATE_KEY: 'operator',
        PAYMENT_AUTHORIZER_PRIVATE_KEY: 'operator',
        SETTLEMENT_SIGNER_PRIVATE_KEY: 'settlement',
      }),
    ).toThrow('PAYMENT_AUTHORIZER_PRIVATE_KEY must differ');
  });

  it('rejects missing chain id', () => {
    expect(() =>
      validateEnv({
        ...base,
        BLOCKCHAIN_RPC_URL: 'http://127.0.0.1:8545',
        AEGORA_DEPLOYMENT_MANIFEST_PATH: 'x',
        OPERATOR_PRIVATE_KEY: '1',
        SETTLEMENT_SIGNER_PRIVATE_KEY: '2',
      }),
    ).toThrow('missing ethers chain config');
  });

  it('rejects missing operator key', () => {
    expect(() =>
      validateEnv({
        ...base,
        BLOCKCHAIN_RPC_URL: 'http://127.0.0.1:8545',
        CHAIN_ID: '31337',
        AEGORA_DEPLOYMENT_MANIFEST_PATH: 'x',
        SETTLEMENT_SIGNER_PRIVATE_KEY: '2',
      }),
    ).toThrow('missing ethers chain config');
  });

  it('rejects missing settlement signer key', () => {
    expect(() =>
      validateEnv({
        ...base,
        BLOCKCHAIN_RPC_URL: 'http://127.0.0.1:8545',
        CHAIN_ID: '31337',
        AEGORA_DEPLOYMENT_MANIFEST_PATH: 'x',
        OPERATOR_PRIVATE_KEY: '1',
      }),
    ).toThrow('missing ethers chain config');
  });

  it('accepts disabled mode with no new variables', () => {
    expect(validateEnv({ NODE_ENV: 'test' }).CHAIN_ADAPTER).toBe('disabled');
  });
});
