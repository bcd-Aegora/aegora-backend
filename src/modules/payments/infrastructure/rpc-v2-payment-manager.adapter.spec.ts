import type { ConfigService } from '@nestjs/config';
import { ErrorCodes } from '../../../app/errors/error-codes';
import { AppError } from '../../../app/errors/app-error';
import {
  ChainConfigError,
  ChainRevertError,
  ChainUncertainError,
} from '../../../infrastructure/blockchain/chain.errors';
import type { PaymentManagerV2Adapter } from '../../../infrastructure/blockchain/v2/payment-manager-v2.adapter';
import type { PaymentV2Adapters } from '../../../infrastructure/blockchain/v2/payment-v2.factory';
import type { PaymentManagerAuthorizeInput } from '../ports/payment-manager.port';
import { PaymentV2Gateway } from './payment-v2.gateway';
import {
  RpcV2PaymentManagerAdapter,
  toPaymentManagerV2Input,
} from './rpc-v2-payment-manager.adapter';

const PAYTO = '0x00000000000000000000000000000000000000a1';
const ASSET = '0x00000000000000000000000000000000000000b2';
const POLICY = 'ab'.repeat(32);
const FINGERPRINT = 'cd'.repeat(32);
const EXPIRES = new Date(1_900_000_000_000);

const INPUT: PaymentManagerAuthorizeInput = {
  paymentId: 'prq_1',
  agentId: 'agt_1',
  providerId: 'prov_1',
  network: 'eip155:84532',
  payTo: PAYTO,
  assetAddress: ASSET,
  amountBaseUnits: '1000',
  policyHash: POLICY,
  policyVersion: 1,
  approvalRef: null,
  expiresAt: EXPIRES,
  workspaceId: 'ws_1',
  requestFingerprint: FINGERPRINT,
  requiresApproval: false,
};

const BOUND = {
  paymentId: 'prq_1',
  agentId: 'agt_1',
  payTo: PAYTO,
  assetAddress: ASSET,
  amountBaseUnits: '1000',
};

function setup(managerOverrides: Record<string, unknown> = {}) {
  const manager = {
    authorize: jest.fn(async () => ({
      txHash: null,
      blockNumber: 0,
      alreadyDone: true,
    })),
    isReadyForSettlement: jest.fn(async () => true),
    ...managerOverrides,
  };
  const gateway = new PaymentV2Gateway({} as ConfigService);
  gateway.useAdapters({
    manager: manager as unknown as PaymentManagerV2Adapter,
    vault: {} as PaymentV2Adapters['vault'],
    latestBlockTimestamp: async () => 0n,
  });
  return { adapter: new RpcV2PaymentManagerAdapter(gateway), manager };
}

describe('RpcV2PaymentManagerAdapter', () => {
  it('reports the rpc-v2 mode', () => {
    const { adapter } = setup();
    expect(adapter.mode()).toBe('rpc-v2');
  });

  it('forwards an ALLOW authorization with exact base units, seconds and a hashed approval reference', async () => {
    const { adapter, manager } = setup();

    await adapter.authorize(INPUT);

    expect(manager.authorize).toHaveBeenCalledWith({
      paymentId: 'prq_1',
      workspaceId: 'ws_1',
      agentId: 'agt_1',
      providerId: 'prov_1',
      payTo: PAYTO,
      asset: ASSET,
      amountBaseUnits: 1000n,
      policyHash: POLICY,
      policyVersion: 1n,
      requestFingerprint: FINGERPRINT,
      approvalRef: `0x${'0'.repeat(64)}`,
      expiresAt: 1_900_000_000n,
      requiresApproval: false,
      approvals: [],
    });
  });

  it('defaults requiresApproval to true when the caller omits it, so an unknown decision fails closed', async () => {
    const { adapter, manager } = setup();
    const { requiresApproval: _omitted, ...withoutFlag } = INPUT;
    void _omitted;

    await adapter.authorize(withoutFlag);

    expect(manager.authorize).toHaveBeenCalledWith(
      expect.objectContaining({ requiresApproval: true }),
    );
  });

  it('forwards approver signatures unchanged for the on-chain check', async () => {
    const { adapter, manager } = setup();
    const approvals = [{ approver: PAYTO, signature: `0x${'01'.repeat(65)}` }];

    await adapter.authorize({ ...INPUT, requiresApproval: true, approvals });

    expect(manager.authorize).toHaveBeenCalledWith(
      expect.objectContaining({ requiresApproval: true, approvals }),
    );
  });

  it('rejects a payment without a workspace before calling the chain', async () => {
    const { adapter, manager } = setup();

    await expect(
      adapter.authorize({ ...INPUT, workspaceId: undefined }),
    ).rejects.toMatchObject({
      code: ErrorCodes.PAYMENT_MANAGER_DENIED,
      message: expect.stringContaining('workspaceId is required') as string,
    });
    expect(manager.authorize).not.toHaveBeenCalled();
  });

  it('rejects a payment without a request fingerprint before calling the chain', async () => {
    const { adapter, manager } = setup();

    await expect(
      adapter.authorize({ ...INPUT, requestFingerprint: '  ' }),
    ).rejects.toMatchObject({
      message: expect.stringContaining(
        'requestFingerprint is required',
      ) as string,
    });
    expect(manager.authorize).not.toHaveBeenCalled();
  });

  it('maps a replayed paymentId to PAYMENT_MANAGER_REPLAY', async () => {
    const { adapter } = setup({
      authorize: jest.fn(async () => {
        throw new ChainRevertError(
          'PaymentIdAlreadyUsed',
          'AegoraPaymentManager',
          'authorizeWithApprovers',
        );
      }),
    });

    await expect(adapter.authorize(INPUT)).rejects.toMatchObject({
      code: ErrorCodes.PAYMENT_MANAGER_REPLAY,
      httpStatus: 409,
    });
  });

  it('maps an expired authorization to PAYMENT_MANAGER_EXPIRED', async () => {
    const { adapter } = setup({
      authorize: jest.fn(async () => {
        throw new ChainRevertError(
          'AlreadyExpired(uint64)',
          'AegoraPaymentManager',
          'authorizeWithApprovers',
        );
      }),
    });

    await expect(adapter.authorize(INPUT)).rejects.toMatchObject({
      code: ErrorCodes.PAYMENT_MANAGER_EXPIRED,
    });
  });

  it('explains a REVIEW payment that has no approver signatures yet', async () => {
    const { adapter } = setup({
      authorize: jest.fn(async () => {
        throw new ChainRevertError(
          'ApprovalsRequired: REVIEW payment has no approver signatures',
          'AegoraPaymentManager',
          'authorizeWithApprovers',
        );
      }),
    });

    const error = await adapter
      .authorize({ ...INPUT, requiresApproval: true })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe(ErrorCodes.PAYMENT_MANAGER_DENIED);
    expect((error as AppError).httpStatus).toBe(409);
    expect((error as AppError).message).toContain('no approver signatures');
    expect((error as AppError).message).toContain(
      'Check the on-chain registry setup',
    );
  });

  it('reports a misconfigured deployment as 501 with the reason', async () => {
    const { adapter } = setup({
      authorize: jest.fn(async () => {
        throw new ChainConfigError(
          'AegoraPaymentManager registry does not match',
        );
      }),
    });

    await expect(adapter.authorize(INPUT)).rejects.toMatchObject({
      httpStatus: 501,
      message: expect.stringContaining('not configured') as string,
    });
  });

  it('reports an unknown write outcome as retryable, never as a plain failure', async () => {
    const { adapter } = setup({
      authorize: jest.fn(async () => {
        throw new ChainUncertainError('Receipt timeout', `0x${'c'.repeat(64)}`);
      }),
    });

    await expect(adapter.authorize(INPUT)).rejects.toMatchObject({
      httpStatus: 502,
      message: expect.stringContaining('Retry the same payment') as string,
    });
  });

  it('redacts key-shaped values and RPC URLs from unexpected errors', async () => {
    const { adapter } = setup({
      authorize: jest.fn(async () => {
        throw new Error(
          `socket hang up via https://rpc.example/v2/SECRETKEY with 0x${'e'.repeat(64)}`,
        );
      }),
    });

    const error = await adapter.authorize(INPUT).catch((e: unknown) => e);

    expect((error as AppError).httpStatus).toBe(502);
    expect((error as AppError).message).not.toContain('SECRETKEY');
    expect((error as AppError).message).not.toContain('e'.repeat(64));
    expect((error as AppError).message).toContain('[url redacted]');
    expect((error as AppError).message).toContain('0x[redacted]');
  });

  it('checks readiness against the bound payee, asset and amount', async () => {
    const { adapter, manager } = setup();

    await expect(adapter.isReady(BOUND)).resolves.toBe(true);
    expect(manager.isReadyForSettlement).toHaveBeenCalledWith({
      paymentId: 'prq_1',
      agentId: 'agt_1',
      payTo: PAYTO,
      asset: ASSET,
      amountBaseUnits: 1000n,
    });
  });

  it('consume is a no-op because the vault consumes the authorization', async () => {
    const { adapter, manager } = setup();

    await expect(adapter.consume()).resolves.toBeUndefined();
    expect(manager.authorize).not.toHaveBeenCalled();
  });
});

describe('toPaymentManagerV2Input', () => {
  const base: PaymentManagerAuthorizeInput = {
    paymentId: 'pay-1',
    agentId: 'agt-1',
    providerId: 'prov-1',
    network: 'eip155:84532',
    payTo: '0x00000000000000000000000000000000000000aa',
    assetAddress: '0x00000000000000000000000000000000000000bb',
    amountBaseUnits: '2000',
    policyHash: `0x${'ab'.repeat(32)}`,
    policyVersion: 3,
    approvalRef: null,
    expiresAt: new Date('2030-01-01T00:00:00.900Z'),
    workspaceId: 'ws-1',
    requestFingerprint: `0x${'cd'.repeat(32)}`,
  };

  it('converts amounts and versions to bigint and the expiry to whole seconds', () => {
    expect(toPaymentManagerV2Input(base)).toMatchObject({
      asset: base.assetAddress,
      amountBaseUnits: 2000n,
      policyVersion: 3n,
      expiresAt: BigInt(Date.UTC(2030, 0, 1) / 1000),
      approvalRef: `0x${'0'.repeat(64)}`,
      approvals: [],
    });
  });

  it('requires approval when the caller does not say otherwise (fails closed)', () => {
    expect(toPaymentManagerV2Input(base).requiresApproval).toBe(true);
    expect(
      toPaymentManagerV2Input({ ...base, requiresApproval: false })
        .requiresApproval,
    ).toBe(false);
  });

  it.each(['workspaceId', 'requestFingerprint'] as const)(
    'refuses a missing %s',
    (field) => {
      expect(() => toPaymentManagerV2Input({ ...base, [field]: ' ' })).toThrow(
        `${field} is required for rpc-v2`,
      );
    },
  );
});
