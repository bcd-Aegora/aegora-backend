import { ConfigService } from '@nestjs/config';
import { StaticAssetAddressResolver } from './static-payto.resolver';

describe('StaticAssetAddressResolver', () => {
  const address = '0x00000000000000000000000000000000000000b2';

  it.each(['eip155:84532:USDC', 'eip155:84532:usdc'])(
    'matches the map key %s',
    async (key) => {
      const resolver = new StaticAssetAddressResolver({
        get: (name: string) =>
          name === 'AEGORA_ASSET_ADDRESS_MAP'
            ? JSON.stringify({ [key]: address })
            : 'rpc',
      } as unknown as ConfigService);

      await expect(resolver.resolve('USDC', 'eip155:84532')).resolves.toBe(
        address,
      );
    },
  );
});
