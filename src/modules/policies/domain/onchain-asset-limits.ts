import type { PolicyRules } from './policy-rules';

export type OnChainAssetLimits = {
  hardLimitBaseUnits: bigint;
  autonomousLimitBaseUnits: bigint;
};

/**
 * Per-asset limits written to the V2 Registry for an allowed asset (ADR-0017).
 *
 * - hard = perTransactionMax: the evaluator BLOCKs above it, so the chain does too.
 * - autonomous = min(approvalThreshold, perTransactionMax): the evaluator returns
 *   REVIEW above the threshold, so the chain demands approver signatures above it.
 *   The contract requires autonomous <= hard, hence the min.
 */
export function onChainAssetLimits(
  rules: Pick<
    PolicyRules,
    'perTransactionMaxBaseUnits' | 'approvalThresholdBaseUnits'
  >,
): OnChainAssetLimits {
  const hard = baseUnits(
    rules.perTransactionMaxBaseUnits,
    'perTransactionMaxBaseUnits',
  );
  const threshold = baseUnits(
    rules.approvalThresholdBaseUnits,
    'approvalThresholdBaseUnits',
  );
  return {
    hardLimitBaseUnits: hard,
    autonomousLimitBaseUnits: threshold < hard ? threshold : hard,
  };
}

/** Limits for an asset the policy no longer allows: any non-zero amount reverts. */
export const CLOSED_ASSET_LIMITS: OnChainAssetLimits = {
  hardLimitBaseUnits: 0n,
  autonomousLimitBaseUnits: 0n,
};

function baseUnits(value: string, field: string): bigint {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) {
    throw new Error(`${field} must be a non-negative integer string`);
  }
  return BigInt(value);
}
