import { readAuthorizationState } from './viem-authorization-state.reader';

const client = (chainId: number) => ({
  getChainId: () => Promise.resolve(chainId),
  getBlock: () => Promise.resolve({ number: 7n, timestamp: 100n }),
  readContract: jest.fn().mockResolvedValue(true),
});

it('reads state at one block', async () => {
  const c = client(84532);
  await expect(readAuthorizationState(c, '0xabc', '0xdef')).resolves.toEqual({
    used: true,
    blockTime: new Date(100_000),
  });
  expect(c.readContract).toHaveBeenCalledWith(
    expect.objectContaining({ blockNumber: 7n }),
  );
});

it('refuses the wrong chain, which would look unused', async () => {
  await expect(
    readAuthorizationState(client(1), '0xabc', '0xdef'),
  ).rejects.toThrow('84532');
});
