export const PAYTO_RESOLVER_PORT = Symbol('PAYTO_RESOLVER_PORT');

/**
 * Maps a provider/service key to an on-chain recipient address.
 * Prefer workspace catalog (`PaidService.payTo`); fall back to env / synthetic.
 */
export type PayToResolverPort = {
  resolve(workspaceId: string, providerId: string): Promise<string>;
};

export const ASSET_ADDRESS_RESOLVER_PORT = Symbol(
  'ASSET_ADDRESS_RESOLVER_PORT',
);

export type AssetAddressResolverPort = {
  resolve(asset: string, network: string): Promise<string>;
};
