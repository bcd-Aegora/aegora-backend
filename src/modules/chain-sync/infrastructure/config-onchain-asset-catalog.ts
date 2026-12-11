import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  assetsForNetwork,
  parseAddressMap,
} from '../../../infrastructure/blockchain/address-map';
import type { OnChainAssetCatalog } from '../ports/onchain-asset-catalog.port';

/** Assets on `eip155:<CHAIN_ID>` from AEGORA_ASSET_ADDRESS_MAP, the map settlement uses. */
@Injectable()
export class ConfigOnChainAssetCatalog implements OnChainAssetCatalog {
  constructor(private readonly config: ConfigService) {}

  network(): string {
    const chainId = this.config.get<string>('CHAIN_ID')?.trim();
    if (!chainId || !/^[1-9][0-9]*$/.test(chainId)) {
      throw new Error('CHAIN_ID must be a positive integer for Registry sync');
    }
    return `eip155:${chainId}`;
  }

  assets(): Array<{ symbol: string; address: string }> {
    return assetsForNetwork(
      parseAddressMap(this.config.get<string>('AEGORA_ASSET_ADDRESS_MAP')),
      this.network(),
    );
  }
}
