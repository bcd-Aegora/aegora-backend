import { providerTrustSnapshot } from '../../policies/domain/evaluate-policy';
import { stubTrustForProviderId } from './stub-trust.adapter';

describe('stubTrustForProviderId', () => {
  it('treats ordinary provider ids as verified', () => {
    expect(stubTrustForProviderId('prov_atlas_research')).toEqual(
      providerTrustSnapshot({
        verified: true,
        adminVerified: true,
        ownershipBound: true,
      }),
    );
  });

  it('marks ids containing unverified as not verified', () => {
    expect(stubTrustForProviderId('prov_demo_unverified')).toEqual(
      providerTrustSnapshot(),
    );
    expect(stubTrustForProviderId('PROV_UNVERIFIED_VENDOR')).toEqual(
      providerTrustSnapshot(),
    );
  });
});
