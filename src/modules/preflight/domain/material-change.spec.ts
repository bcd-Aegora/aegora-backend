import {
  MATERIAL_AMOUNT_CHANGE_BPS,
  materialChangeFlags,
} from './material-change';

describe('materialChangeFlags', () => {
  it('is inert without a related prior', () => {
    expect(
      materialChangeFlags({
        amountBaseUnits: '1000',
        payTo: '0xabc',
        requestFingerprint: 'fp_1',
        prior: null,
      }),
    ).toEqual({ materialAmountChange: false, materialRecipientChange: false });
  });

  it('flags a ≥20% amount change', () => {
    expect(MATERIAL_AMOUNT_CHANGE_BPS).toBe(2000n);
    expect(
      materialChangeFlags({
        amountBaseUnits: '1200',
        payTo: '0xabc',
        requestFingerprint: 'fp_2',
        prior: {
          amountBaseUnits: '1000',
          payToSnapshot: '0xabc',
          requestFingerprint: 'fp_1',
        },
      }).materialAmountChange,
    ).toBe(true);
  });

  it('does not flag a sub-threshold amount change', () => {
    expect(
      materialChangeFlags({
        amountBaseUnits: '1199',
        payTo: '0xabc',
        requestFingerprint: 'fp_2',
        prior: {
          amountBaseUnits: '1000',
          payToSnapshot: '0xabc',
          requestFingerprint: 'fp_1',
        },
      }).materialAmountChange,
    ).toBe(false);
  });

  it('blocks when payTo snapshots differ', () => {
    expect(
      materialChangeFlags({
        amountBaseUnits: '1000',
        payTo: '0xBBB',
        requestFingerprint: 'fp_2',
        prior: {
          amountBaseUnits: '1000',
          payToSnapshot: '0xaaa',
          requestFingerprint: 'fp_1',
        },
      }),
    ).toEqual({ materialAmountChange: false, materialRecipientChange: true });
  });
});
