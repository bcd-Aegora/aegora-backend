export const PAYTO_RESOLVER_PORT = Symbol('PAYTO_RESOLVER_PORT');

/**
 * Maps a provider id (or paid-resource id) to an on-chain recipient address.
 * Until the provider catalog is persisted, resolution uses address-shaped ids
 * and optional static map config.
 */
export type PayToResolverPort = {
  resolve(providerId: string): Promise<string>;
};

export const ASSET_ADDRESS_RESOLVER_PORT = Symbol('ASSET_ADDRESS_RESOLVER_PORT');

export type AssetAddressResolverPort = {
  resolve(asset: string, network: string): Promise<string>;
};
