import { Injectable } from '@nestjs/common';
import {
  providerTrustSnapshot,
  type ProviderTrustSnapshot,
} from '../../policies/domain/evaluate-policy';
import type { TrustPort } from '../ports/trust.port';

/**
 * Temporary adapter until the provider registry / trust module lands.
 *
 * Demo convention: provider ids that contain `unverified` (case-insensitive)
 * report unverified evidence so live preflight can exercise PROVIDER_NOT_VERIFIED.
 * All other ids remain verified with a stub ownership bind.
 */
export function stubTrustForProviderId(
  providerId: string,
): ProviderTrustSnapshot {
  const verified = !providerId.toLowerCase().includes('unverified');
  return providerTrustSnapshot({
    verified,
    adminVerified: verified,
    ownershipBound: verified,
  });
}

@Injectable()
export class StubTrustAdapter implements TrustPort {
  async getProviderTrust(lookup: {
    providerId: string;
  }): Promise<ProviderTrustSnapshot> {
    return stubTrustForProviderId(lookup.providerId);
  }
}
