import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppError } from '../../../app/errors/app-error';
import { ErrorCodes } from '../../../app/errors/error-codes';
import { ProvidersService } from '../../providers/providers.service';
import type { PayToResolverPort } from '../ports/payto.resolver.port';
import { parseAddressMap } from '../../../infrastructure/blockchain/address-map';
import { syntheticAddressFromId } from './in-process-payment-manager.adapter';

/**
 * Resolves providerId → payTo:
 * 1) providerId already an address
 * 2) workspace provider catalog (externalKey or service id, ACTIVE)
 * 3) AEGORA_PAYTO_MAP env JSON
 * 4) inprocess synthetic address (demo only)
 */
@Injectable()
export class CatalogPayToResolver implements PayToResolverPort {
  constructor(
    private readonly config: ConfigService,
    private readonly providers: ProvidersService,
  ) {}

  async resolve(workspaceId: string, providerId: string): Promise<string> {
    const trimmed = providerId.trim();
    if (/^0x[a-fA-F0-9]{40}$/.test(trimmed)) {
      return trimmed.toLowerCase();
    }

    const fromCatalog = await this.providers.resolveActivePayTo(
      workspaceId,
      trimmed,
    );
    if (fromCatalog) {
      return fromCatalog.toLowerCase();
    }

    const map = parseAddressMap(this.config.get<string>('AEGORA_PAYTO_MAP'));
    const mapped = map[trimmed];
    if (mapped) {
      return mapped;
    }

    const mode = (
      this.config.get<string>('PAYMENT_MANAGER_MODE') ?? 'inprocess'
    )
      .trim()
      .toLowerCase();
    if (mode === 'inprocess') {
      return syntheticAddressFromId(`payto:${trimmed}`);
    }

    throw new AppError(
      ErrorCodes.PAYMENT_PAYTO_UNRESOLVED,
      `No payTo for "${trimmed}" (register a service, set AEGORA_PAYTO_MAP, or use an 0x address)`,
      409,
    );
  }
}
