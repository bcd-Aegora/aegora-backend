import { Injectable } from '@nestjs/common';
import type { ProviderTrustSnapshot } from '../../policies/domain/evaluate-policy';
import type { TrustPort } from '../ports/trust.port';

/**
 * Temporary adapter until the provider registry / trust module lands.
 *
 * Demo convention: provider ids that contain `unverified` (case-insensitive)
 * report `{ verified: false }` so live preflight can exercise PROVIDER_NOT_VERIFIED.
 * All other ids remain verified.
 */
export function stubTrustForProviderId(
  providerId: string,
): ProviderTrustSnapshot {
  return {
    verified: !providerId.toLowerCase().includes('unverified'),
  };
}

@Injectable()
export class StubTrustAdapter implements TrustPort {
  async getProviderTrust(lookup: {
    providerId: string;
  }): Promise<ProviderTrustSnapshot> {
    return stubTrustForProviderId(lookup.providerId);
  }
}
