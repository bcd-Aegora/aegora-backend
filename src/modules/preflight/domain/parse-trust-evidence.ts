import {
  providerTrustSnapshot,
  type ProviderTrustSnapshot,
} from '../../policies/domain/evaluate-policy';

/** Coerce persisted JSON (or null) into a typed evidence profile. */
export function parseTrustEvidence(
  value: unknown,
): ProviderTrustSnapshot | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  const row = value as Record<string, unknown>;
  return providerTrustSnapshot({
    verified: row.verified === true,
    adminVerified: row.adminVerified === true,
    settledCount: asNonNegativeInt(row.settledCount),
    failedCount: asNonNegativeInt(row.failedCount),
    ownershipBound: row.ownershipBound === true,
  });
}

function asNonNegativeInt(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return 0;
  }
  return Math.floor(value);
}
