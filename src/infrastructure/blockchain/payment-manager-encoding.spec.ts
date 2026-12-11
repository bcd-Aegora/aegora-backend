import { id, ZeroHash } from 'ethers';
import {
  toApprovalRefBytes32,
  toBytes32Id,
  toUnixSeconds,
} from './payment-manager-encoding';

describe('payment-manager-encoding', () => {
  it('hashes opaque ids with keccak256', () => {
    expect(toBytes32Id('agt_1')).toBe(id('agt_1'));
  });

  it('passes through 32-byte hex', () => {
    const hex = id('already-hashed');
    expect(toBytes32Id(hex)).toBe(hex.toLowerCase());
  });

  it('maps null approval to ZeroHash', () => {
    expect(toApprovalRefBytes32(null)).toBe(ZeroHash);
  });

  it('converts dates to unix seconds', () => {
    expect(toUnixSeconds(new Date('2026-11-11T12:00:00.000Z'))).toBe(
      1794398400n,
    );
  });
});
