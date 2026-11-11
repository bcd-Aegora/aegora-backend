import { Injectable } from '@nestjs/common';
import type { ProviderTrustSnapshot } from '../../policies/domain/evaluate-policy';
import type { TrustPort } from '../ports/trust.port';

/** Temporary adapter until provider registry / trust module lands. */
@Injectable()
export class StubTrustAdapter implements TrustPort {
  async getProviderTrust(_providerId: string): Promise<ProviderTrustSnapshot> {
    return { verified: true };
  }
}
