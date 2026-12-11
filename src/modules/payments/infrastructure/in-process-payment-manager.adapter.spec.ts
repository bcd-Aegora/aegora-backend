import { ErrorCodes } from '../../../app/errors/error-codes';
import {
  InProcessPaymentManagerAdapter,
  syntheticAddressFromId,
} from './in-process-payment-manager.adapter';

describe('InProcessPaymentManagerAdapter', () => {
  const now = new Date('2026-11-11T12:00:00.000Z');
  const payTo = syntheticAddressFromId('payto:prov_1');
  const assetAddress = syntheticAddressFromId('asset:eip155:84532:USDC');
  let manager: InProcessPaymentManagerAdapter;

  beforeEach(() => {
    manager = new InProcessPaymentManagerAdapter();
  });

  const base = {
    paymentId: 'nonce-1',
    workspaceId: 'ws_1',
    agentId: 'agt_1',
    providerId: 'prov_1',
    network: 'eip155:84532',
    payTo,
    assetAddress,
    amountBaseUnits: '1000',
    policyHash: 'hash',
    policyVersion: 1,
    requestFingerprint: 'fp_1',
    approvalRef: null as string | null,
    requiresApproval: false,
    approvers: [] as string[],
    approverSignatures: [] as string[],
    expiresAt: new Date(now.getTime() + 60_000),
    now,
  };

  it('authorizes then consumes exact fields once', async () => {
    await manager.authorize(base);
    expect(
      await manager.isReady(
        {
          paymentId: base.paymentId,
          agentId: base.agentId,
          payTo: base.payTo,
          assetAddress: base.assetAddress,
          amountBaseUnits: base.amountBaseUnits,
        },
        now,
      ),
    ).toBe(true);

    await manager.consume(
      {
        paymentId: base.paymentId,
        agentId: base.agentId,
        payTo: base.payTo,
        assetAddress: base.assetAddress,
        amountBaseUnits: base.amountBaseUnits,
      },
      now,
    );

    await expect(
      manager.consume(
        {
          paymentId: base.paymentId,
          agentId: base.agentId,
          payTo: base.payTo,
          assetAddress: base.assetAddress,
          amountBaseUnits: base.amountBaseUnits,
        },
        now,
      ),
    ).rejects.toMatchObject({ code: ErrorCodes.PAYMENT_MANAGER_DENIED });
  });

  it('rejects paymentId replay on authorize', async () => {
    await manager.authorize(base);
    await expect(manager.authorize(base)).rejects.toMatchObject({
      code: ErrorCodes.PAYMENT_MANAGER_REPLAY,
    });
  });

  it('rejects amount mismatch on consume', async () => {
    await manager.authorize(base);
    await expect(
      manager.consume(
        {
          paymentId: base.paymentId,
          agentId: base.agentId,
          payTo: base.payTo,
          assetAddress: base.assetAddress,
          amountBaseUnits: '999',
        },
        now,
      ),
    ).rejects.toMatchObject({ code: ErrorCodes.PAYMENT_MANAGER_MISMATCH });
  });
});
