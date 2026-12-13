import { classifyAttempt, selectRequirement, X402_USDC } from './x402-service';

const good = {
  scheme: 'exact',
  network: 'eip155:84532' as const,
  asset: X402_USDC,
  amount: '1000',
  payTo: '0x00000000000000000000000000000000000000A1',
  maxTimeoutSeconds: 600,
  extra: { name: 'USDC', version: '2', invoiceId: 'i1' },
};
const offer = (...accepts: (typeof good)[]) => ({
  x402Version: 2,
  resource: { url: 'https://service.example/rates' },
  accepts,
});
const expected = {
  payTo: '0x00000000000000000000000000000000000000a1',
  maxPrice: '5000',
  amount: '1000',
};

describe('selectRequirement', () => {
  it('skips a mainnet option listed first and keeps the extra fields', () => {
    const mainnet = { ...good, network: 'eip155:8453' as never };
    expect(selectRequirement(offer(mainnet, good), expected)).toEqual({
      requirement: good,
    });
  });

  it.each([
    ['network', { network: 'eip155:8453' }],
    ['asset', { asset: '0x0000000000000000000000000000000000000001' }],
    ['scheme', { scheme: 'upto' }],
    ['payTo', { payTo: '0x00000000000000000000000000000000000000b2' }],
    ['amount', { amount: '1001' }],
    ['timeout', { maxTimeoutSeconds: 601 }],
    ['token name', { extra: { name: 'USD Coin', version: '2' } }],
    [
      'permit2',
      { extra: { name: 'USDC', version: '2', assetTransferMethod: 'permit2' } },
    ],
  ])('refuses a wrong %s', (_label, patch) => {
    const result = selectRequirement(
      offer({ ...good, ...patch } as typeof good),
      expected,
    );
    expect(result).toHaveProperty('reason');
  });

  it('refuses a price above the limit', () => {
    expect(
      selectRequirement(offer({ ...good, amount: '6000' }), {
        ...expected,
        amount: undefined,
      }),
    ).toHaveProperty('reason');
  });

  it('refuses x402 version 1', () => {
    expect(
      selectRequirement({ ...offer(good), x402Version: 1 }, expected),
    ).toHaveProperty('reason');
  });
});

describe('classifyAttempt', () => {
  const validBefore = new Date('2026-12-14T00:10:00Z');
  const before = new Date('2026-12-14T00:05:00Z');
  it('follows the chain', () => {
    expect(
      classifyAttempt({ used: true, blockTime: before }, validBefore),
    ).toBe('SETTLED');
    expect(
      classifyAttempt({ used: false, blockTime: before }, validBefore),
    ).toBe('UNKNOWN');
    expect(
      classifyAttempt({ used: false, blockTime: validBefore }, validBefore),
    ).toBe('FAILED');
  });
});
