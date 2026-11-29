import { ethers } from 'ethers';
import {
  normalizePolicyHash,
  toAgentBytes32,
  toPaymentBytes32,
  toProviderBytes32,
} from './chain-ids';

describe('chain id mappings', () => {
  it('maps agent, provider and payment ids to keccak256 bytes32', () => {
    expect(toAgentBytes32('agent-1')).toBe(ethers.id('agent-1'));
    expect(toProviderBytes32('provider-1')).toBe(ethers.id('provider-1'));
    expect(toPaymentBytes32('payment-request-1')).toBe(
      ethers.id('payment-request-1'),
    );
  });

  it('normalizes lowercase and uppercase 64-character policy hashes', () => {
    const hash = 'a'.repeat(64);
    expect(normalizePolicyHash(hash)).toBe(`0x${hash}`);
    expect(normalizePolicyHash(hash.toUpperCase())).toBe(`0x${hash}`);
  });

  it('rejects policy hashes shorter than 32 bytes', () => {
    expect(() => normalizePolicyHash('aa')).toThrow('exactly 32 bytes');
  });

  it('rejects policy hashes with a 0x prefix', () => {
    expect(() => normalizePolicyHash(`0x${'aa'.repeat(32)}`)).toThrow(
      'without a 0x prefix',
    );
  });
});
