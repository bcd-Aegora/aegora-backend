import { Injectable } from '@nestjs/common';
import type { ProviderTrustSnapshot } from '../../policies/domain/evaluate-policy';
import { ProvidersService } from '../../providers/providers.service';
import type { ProviderTrustLookup, TrustPort } from '../ports/trust.port';

/**
 * Catalog-backed trust evidence profile:
 * admin verification (`providers.verified` + ACTIVE), settlement metrics,
 * and catalog recipient binding (`payTo`).
 * Unknown / paused / revoked providers fail closed as unverified.
 */
@Injectable()
export class CatalogTrustAdapter implements TrustPort {
  constructor(private readonly providers: ProvidersService) {}

  async getProviderTrust(
    lookup: ProviderTrustLookup,
  ): Promise<ProviderTrustSnapshot> {
    return this.providers.resolveProviderTrust(
      lookup.workspaceId,
      lookup.providerId,
    );
  }
}
