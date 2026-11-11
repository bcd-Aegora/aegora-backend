import { stubTrustForProviderId } from './stub-trust.adapter';

describe('stubTrustForProviderId', () => {
  it('treats ordinary provider ids as verified', () => {
    expect(stubTrustForProviderId('prov_atlas_research')).toEqual({
      verified: true,
    });
  });

  it('marks ids containing unverified as not verified', () => {
    expect(stubTrustForProviderId('prov_demo_unverified')).toEqual({
      verified: false,
    });
    expect(stubTrustForProviderId('PROV_UNVERIFIED_VENDOR')).toEqual({
      verified: false,
    });
  });
});
