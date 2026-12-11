import {
  toPaymentManagerV2Input,
  type PaymentManagerV2InputSource,
} from './payment-manager-v2-input';

describe('toPaymentManagerV2Input', () => {
  const base: PaymentManagerV2InputSource = {
    paymentId: 'pay-1',
    agentId: 'agt-1',
    providerId: 'prov-1',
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
