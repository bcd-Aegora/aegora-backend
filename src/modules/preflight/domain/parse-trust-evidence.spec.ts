import { providerTrustSnapshot } from '../../policies/domain/evaluate-policy';
import { parseTrustEvidence } from './parse-trust-evidence';

describe('parseTrustEvidence', () => {
  it('returns null for missing or invalid values', () => {
    expect(parseTrustEvidence(null)).toBeNull();
    expect(parseTrustEvidence(undefined)).toBeNull();
    expect(parseTrustEvidence('nope')).toBeNull();
    expect(parseTrustEvidence([])).toBeNull();
  });

  it('coerces a persisted JSON object into the evidence profile', () => {
    expect(
      parseTrustEvidence({
        verified: true,
        adminVerified: true,
        settledCount: 4,
        failedCount: 1,
        ownershipBound: true,
        extra: 'ignored',
      }),
    ).toEqual(
      providerTrustSnapshot({
        verified: true,
        adminVerified: true,
        settledCount: 4,
        failedCount: 1,
        ownershipBound: true,
      }),
    );
  });
});
