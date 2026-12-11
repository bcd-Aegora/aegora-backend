import {
  assetsForNetwork,
  lookupAssetAddress,
  parseAddressMap,
} from './address-map';

const USDC = '0x036cbd53842c5426634e7929541ec2318f3dcf7e';
const EURC = '0x808456652fdb597867f38412077a9182bf77359f';
const OTHER = '0x1111111111111111111111111111111111111111';

describe('address map', () => {
  it('parses addresses lowercased and drops non-address values', () => {
    expect(
      parseAddressMap(
        JSON.stringify({ USDC: USDC.toUpperCase().replace('0X', '0x'), x: 1 }),
      ),
    ).toEqual({ USDC });
  });

  describe('lookupAssetAddress', () => {
    const map = {
      'eip155:84532:USDC': USDC,
      USDC: OTHER,
      EURC,
    };

    it('prefers the network-scoped key, ignoring its case', () => {
      expect(lookupAssetAddress(map, 'usdc', 'EIP155:84532')).toBe(USDC);
    });

    it('falls back to the bare key', () => {
      expect(lookupAssetAddress(map, 'USDC', 'eip155:1')).toBe(OTHER);
      expect(lookupAssetAddress(map, 'EURC', 'eip155:84532')).toBe(EURC);
    });

    it('returns null when nothing matches', () => {
      expect(lookupAssetAddress(map, 'DAI', 'eip155:84532')).toBeNull();
    });
  });

  describe('assetsForNetwork', () => {
    it('lists scoped and bare assets, resolving each like settlement', () => {
      const map = {
        'eip155:84532:USDC': USDC,
        'eip155:1:USDC': OTHER,
        USDC: OTHER,
        EURC,
      };
      expect(assetsForNetwork(map, 'eip155:84532')).toEqual([
        { symbol: 'USDC', address: USDC },
        { symbol: 'EURC', address: EURC },
      ]);
    });

    it('ignores keys scoped to another network', () => {
      expect(
        assetsForNetwork({ 'eip155:1:USDC': OTHER }, 'eip155:84532'),
      ).toEqual([]);
    });
  });
});
