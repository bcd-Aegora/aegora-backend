import { StandardMerkleTree } from '@openzeppelin/merkle-tree';
import { AbiCoder, ethers } from 'ethers';
import { toPaymentBytes32 } from '../chain-ids';
import {
  buildReceiptBatch,
  computeReceiptLeaf,
  type ReceiptBatchEntry,
} from './merkle-receipt-batch';

const HASH_A = `0x${'a'.repeat(64)}`;
const HASH_B = `0x${'b'.repeat(64)}`;
const HASH_C = `0x${'c'.repeat(64)}`;

const ENTRIES: ReceiptBatchEntry[] = [
  { paymentRequestId: 'pay_1', receiptHash: HASH_A },
  { paymentRequestId: 'pay_2', receiptHash: HASH_B },
  // receipt hashes are stored without 0x in the database
  { paymentRequestId: 'pay_3', receiptHash: 'c'.repeat(64) },
];

/** Mirrors OpenZeppelin MerkleProof.verify: sorted-pair hashing, no positional bits. */
function verifyLikeOnChain(
  root: string,
  leaf: string,
  proof: readonly string[],
): boolean {
  let computed = leaf;
  for (const sibling of proof) {
    computed =
      computed.toLowerCase() < sibling.toLowerCase()
        ? ethers.keccak256(ethers.concat([computed, sibling]))
        : ethers.keccak256(ethers.concat([sibling, computed]));
  }
  return computed.toLowerCase() === root.toLowerCase();
}

describe('computeReceiptLeaf', () => {
  it('matches the double-hashed abi.encode formula used by the contract', () => {
    const paymentId = toPaymentBytes32('pay_1');
    const encoded = AbiCoder.defaultAbiCoder().encode(
      ['bytes32', 'bytes32'],
      [paymentId, HASH_A],
    );
    const expected = ethers.keccak256(ethers.keccak256(encoded));
    expect(computeReceiptLeaf(paymentId, HASH_A)).toBe(expected);
  });
});

describe('buildReceiptBatch', () => {
  it('uses the receipt leaf as the root for a single-receipt batch', () => {
    const batch = buildReceiptBatch([ENTRIES[0]]);
    expect(batch.leafCount).toBe(1);
    expect(batch.merkleRoot).toBe(
      computeReceiptLeaf(toPaymentBytes32('pay_1'), HASH_A),
    );
    expect(batch.proofFor('pay_1')).toEqual([]);
  });

  it('produces proofs that verify with sorted-pair MerkleProof semantics', () => {
    const batch = buildReceiptBatch(ENTRIES);
    expect(batch.leafCount).toBe(3);
    for (const entry of ENTRIES) {
      const leaf = computeReceiptLeaf(
        toPaymentBytes32(entry.paymentRequestId),
        entry.receiptHash.startsWith('0x')
          ? entry.receiptHash
          : `0x${entry.receiptHash}`,
      );
      expect(
        verifyLikeOnChain(
          batch.merkleRoot,
          leaf,
          batch.proofFor(entry.paymentRequestId),
        ),
      ).toBe(true);
    }
  });

  it('rejects a proof for a different receipt hash (tamper detection)', () => {
    const batch = buildReceiptBatch(ENTRIES);
    const forged = computeReceiptLeaf(toPaymentBytes32('pay_1'), HASH_C);
    expect(
      verifyLikeOnChain(batch.merkleRoot, forged, batch.proofFor('pay_1')),
    ).toBe(false);
  });

  it('is independent of input order', () => {
    const forward = buildReceiptBatch(ENTRIES);
    const reversed = buildReceiptBatch([...ENTRIES].reverse());
    expect(reversed.merkleRoot).toBe(forward.merkleRoot);
  });

  it('agrees with OpenZeppelin StandardMerkleTree verification', () => {
    const batch = buildReceiptBatch(ENTRIES);
    for (const entry of ENTRIES) {
      const value = [
        toPaymentBytes32(entry.paymentRequestId),
        entry.receiptHash.startsWith('0x')
          ? entry.receiptHash
          : `0x${entry.receiptHash}`,
      ];
      expect(
        StandardMerkleTree.verify(
          batch.merkleRoot,
          ['bytes32', 'bytes32'],
          value,
          batch.proofFor(entry.paymentRequestId),
        ),
      ).toBe(true);
    }
  });

  it('rejects an empty batch', () => {
    expect(() => buildReceiptBatch([])).toThrow(/at least one receipt/);
  });

  it('rejects duplicate paymentRequestId values', () => {
    expect(() =>
      buildReceiptBatch([ENTRIES[0], { ...ENTRIES[0], receiptHash: HASH_B }]),
    ).toThrow(/duplicate paymentRequestId/);
  });

  it('rejects proofs for payments outside the batch', () => {
    const batch = buildReceiptBatch(ENTRIES);
    expect(() => batch.proofFor('pay_missing')).toThrow(/not part of this/);
  });
});
