export const ONCHAIN_ASSET_CATALOG = Symbol('ONCHAIN_ASSET_CATALOG');

/**
 * The assets with a contract address on the configured chain, resolved the
 * same way settlement resolves them (AEGORA_ASSET_ADDRESS_MAP).
 */
export type OnChainAssetCatalog = {
  /** CAIP-2 id of the configured chain, e.g. `eip155:84532`. */
  network(): string;
  assets(): Array<{ symbol: string; address: string }>;
};
