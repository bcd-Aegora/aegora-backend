import { onChainAssetLimits } from './onchain-asset-limits';

describe('onChainAssetLimits', () => {
  it('maps perTransactionMax to hard and the approval threshold to autonomous', () => {
    expect(
      onChainAssetLimits({
        perTransactionMaxBaseUnits: '5000000',
        approvalThresholdBaseUnits: '1000000',
      }),
    ).toEqual({
      hardLimitBaseUnits: 5_000_000n,
      autonomousLimitBaseUnits: 1_000_000n,
    });
  });

  it('caps autonomous at hard when the threshold is above the per-transaction max', () => {
    expect(
      onChainAssetLimits({
        perTransactionMaxBaseUnits: '2000000',
        approvalThresholdBaseUnits: '9000000',
      }),
    ).toEqual({
      hardLimitBaseUnits: 2_000_000n,
      autonomousLimitBaseUnits: 2_000_000n,
    });
  });

  it('keeps a zero threshold: every payment needs approval on chain', () => {
    expect(
      onChainAssetLimits({
        perTransactionMaxBaseUnits: '2000000',
        approvalThresholdBaseUnits: '0',
      }).autonomousLimitBaseUnits,
    ).toBe(0n);
  });

  it('handles amounts beyond the safe JS number range exactly', () => {
    const big = '123456789012345678901234567890';
    expect(
      onChainAssetLimits({
        perTransactionMaxBaseUnits: big,
        approvalThresholdBaseUnits: big,
      }).hardLimitBaseUnits,
    ).toBe(BigInt(big));
  });

  it.each(['', '-1', '1.5', '1e6'])('rejects %p', (bad) => {
    expect(() =>
      onChainAssetLimits({
        perTransactionMaxBaseUnits: bad,
        approvalThresholdBaseUnits: '0',
      }),
    ).toThrow(
      'perTransactionMaxBaseUnits must be a non-negative integer string',
    );
  });
});
