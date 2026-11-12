import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppError } from '../../../app/errors/app-error';
import { ErrorCodes } from '../../../app/errors/error-codes';
import type {
  AssetAddressResolverPort,
  PayToResolverPort,
} from '../ports/payto.resolver.port';
import { syntheticAddressFromId } from './in-process-payment-manager.adapter';

/**
 * Resolves providerId → payTo address.
 * 1) providerId already an address
 * 2) AEGORA_PAYTO_MAP JSON object { "prov_1": "0x..." }
 * 3) if PAYMENT_MANAGER_MODE=inprocess (default), synthetic address from id
 */
@Injectable()
export class StaticPayToResolver implements PayToResolverPort {
  constructor(private readonly config: ConfigService) {}

  async resolve(providerId: string): Promise<string> {
    const trimmed = providerId.trim();
    if (/^0x[a-fA-F0-9]{40}$/.test(trimmed)) {
      return trimmed;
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
    if (map[key]) {
      return map[key];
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

function parseAddressMap(raw: string | undefined): Record<string, string> {
  if (!raw?.trim()) {
    return {};
  }
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'string' && /^0x[a-fA-F0-9]{40}$/.test(v)) {
        out[k] = v;
      }
    }
    return out;
  } catch {
    throw new AppError(
      ErrorCodes.VALIDATION_ERROR,
      'Invalid address map JSON in env',
      500,
    );
  }
}
