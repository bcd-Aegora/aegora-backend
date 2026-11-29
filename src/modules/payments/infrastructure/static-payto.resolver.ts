import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppError } from '../../../app/errors/app-error';
import { ErrorCodes } from '../../../app/errors/error-codes';
import type {
  AssetAddressResolverPort,
  PayToResolverPort,
} from '../ports/payto.resolver.port';
import { parseAddressMap } from './address-map';
import { syntheticAddressFromId } from './in-process-payment-manager.adapter';

/**
 * Env/synthetic payTo resolver (no catalog). Kept for unit tests without ProvidersModule.
 */
@Injectable()
export class StaticPayToResolver implements PayToResolverPort {
  constructor(private readonly config: ConfigService) {}

  async resolve(_workspaceId: string, providerId: string): Promise<string> {
    const trimmed = providerId.trim();
    if (/^0x[a-fA-F0-9]{40}$/.test(trimmed)) {
      return trimmed.toLowerCase();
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
      `No payTo address for provider "${trimmed}" (set AEGORA_PAYTO_MAP or use an 0x address id)`,
      409,
    );
  }
}

@Injectable()
export class StaticAssetAddressResolver implements AssetAddressResolverPort {
  constructor(private readonly config: ConfigService) {}

  async resolve(asset: string, network: string): Promise<string> {
    const key = `${network}:${asset}`.toLowerCase();
    const map = parseAddressMap(
      this.config.get<string>('AEGORA_ASSET_ADDRESS_MAP'),
    );
    const exact = Object.entries(map).find(([k]) => k.toLowerCase() === key);
    if (exact) {
      return exact[1];
    }
    if (map[asset]) {
      return map[asset];
    }

    const mode = (
      this.config.get<string>('PAYMENT_MANAGER_MODE') ?? 'inprocess'
    )
      .trim()
      .toLowerCase();
    if (mode === 'inprocess') {
      return syntheticAddressFromId(`asset:${network}:${asset}`);
    }

    throw new AppError(
      ErrorCodes.PAYMENT_ASSET_UNRESOLVED,
      `No asset contract address for ${asset} on ${network} (set AEGORA_ASSET_ADDRESS_MAP)`,
      409,
    );
  }
}
