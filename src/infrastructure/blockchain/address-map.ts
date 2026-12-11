import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';

export function parseAddressMap(
  raw: string | undefined,
): Record<string, string> {
  if (!raw?.trim()) {
    return {};
  }
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'string' && /^0x[a-fA-F0-9]{40}$/.test(v)) {
        out[k] = v.toLowerCase();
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

/**
 * The address for `asset` on `network`: an exact `<network>:<asset>` key
 * (case-insensitive) wins over a bare `<asset>` key (exact case). Settlement
 * and Registry sync both use this, so on-chain limits are set on the address
 * settlement pays with.
 */
export function lookupAssetAddress(
  map: Record<string, string>,
  asset: string,
  network: string,
): string | null {
  const key = `${network}:${asset}`.toLowerCase();
  const exact = Object.entries(map).find(([k]) => k.toLowerCase() === key);
  if (exact) {
    return exact[1];
  }
  return map[asset] ?? null;
}

export type NetworkAsset = { symbol: string; address: string };

/**
 * Every asset the map gives an address for on `network`: keys scoped to that
 * network (`eip155:84532:USDC`) and bare keys (`USDC`). Each symbol resolves
 * through {@link lookupAssetAddress}, so the scoped key wins as in settlement.
 */
export function assetsForNetwork(
  map: Record<string, string>,
  network: string,
): NetworkAsset[] {
  const prefix = `${network.toLowerCase()}:`;
  const symbols = new Set<string>();
  for (const key of Object.keys(map)) {
    if (key.toLowerCase().startsWith(prefix)) {
      symbols.add(key.slice(prefix.length));
    } else if (!key.includes(':')) {
      symbols.add(key);
    }
  }
  const out: NetworkAsset[] = [];
  for (const symbol of symbols) {
    const address = lookupAssetAddress(map, symbol, network);
    if (address) {
      out.push({ symbol, address });
    }
  }
  return out;
}
