import { Decisions } from '../../policies/domain/decision';
import { computeReceiptHash } from './receipt-hash';

describe('computeReceiptHash', () => {
  const base = {
    paymentRequestId: 'prq_1',
    transactionId: 'tx_1',
    requestFingerprint: 'fp_abc',
    policyVersion: 2,
    policyHash: 'phash',
    decision: Decisions.ALLOW,
    reasonCodes: ['AMOUNT_REVIEW', 'VELOCITY_OK'] as const,
    approvalId: null,
    settlementReference: 'stub:1',
    amountBaseUnits: '1000',
    asset: 'USDC',
    network: 'eip155:84532',
    providerId: 'prov_1',
    correlationId: 'cor_1',
  };

  it('is stable for the same evidence', () => {
    expect(computeReceiptHash(base)).toBe(computeReceiptHash({ ...base }));
  });

  it('sorts reason codes so order does not change the hash', () => {
    const a = computeReceiptHash({
      ...base,
      reasonCodes: ['B', 'A'],
    });
    const b = computeReceiptHash({
      ...base,
      reasonCodes: ['A', 'B'],
    });
    expect(a).toBe(b);
  });

  it('changes when settlement reference changes', () => {
    const a = computeReceiptHash(base);
    const b = computeReceiptHash({
      ...base,
      settlementReference: 'stub:2',
    });
    expect(a).not.toBe(b);
  });
});
