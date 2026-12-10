import { StandardMerkleTree } from '@openzeppelin/merkle-tree';
import { AbiCoder, ethers } from 'ethers';
import { toPaymentBytes32 } from '../chain-ids';
import { normalizeBytes32Hash } from './v2-ids';

/** Leaf encoding shared with `AegoraEvidenceRegistry.computeReceiptLeaf(paymentId, receiptHash)`. */
const RECEIPT_LEAF_TYPES = ['bytes32', 'bytes32'] as const;

export type ReceiptBatchEntry = {
  paymentRequestId: string;
  receiptHash: string;
};

export type ReceiptBatch = {
  /** Value anchored on-chain with `anchorReceiptBatch`. */
  merkleRoot: string;
  leafCount: number;
  /** Proof for one receipt, to pass to `verifyReceiptProof` (empty for a single-receipt batch). */
  proofFor(paymentRequestId: string): string[];
};

/**
 * Receipt leaf exactly as the contract computes it:
 * `keccak256(bytes.concat(keccak256(abi.encode(paymentId, receiptHash))))`.
 * Double hashing separates leaves from internal nodes (second-preimage hardening).
 */
export function computeReceiptLeaf(
  paymentId: string,
  receiptHash: string,
): string {
  const encoded = AbiCoder.defaultAbiCoder().encode(
    [...RECEIPT_LEAF_TYPES],
    [paymentId, receiptHash],
  );
  return ethers.keccak256(ethers.keccak256(encoded));
}

/**
 * Builds a sorted-pair Merkle tree over one batch of receipts (OpenZeppelin StandardMerkleTree).
 * Sorted-pair hashing matches `MerkleProof.verifyCalldata` on-chain, so proofs verify without
 * knowing left/right positions. Input order does not change the root.
 */
export function buildReceiptBatch(
  entries: readonly ReceiptBatchEntry[],
): ReceiptBatch {
  if (entries.length === 0) {
    throw new Error('Receipt batch must contain at least one receipt');
  }
  const values: [string, string][] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    const paymentId = toPaymentBytes32(entry.paymentRequestId);
    if (seen.has(paymentId)) {
      throw new Error('Receipt batch contains a duplicate paymentRequestId');
    }
    seen.add(paymentId);
    values.push([
      paymentId,
      normalizeBytes32Hash(entry.receiptHash, 'receiptHash'),
    ]);
  }

  const tree = StandardMerkleTree.of(values, [...RECEIPT_LEAF_TYPES]);
  const indexByPaymentId = new Map<string, number>();
  for (const [index, [paymentId]] of tree.entries()) {
    indexByPaymentId.set(paymentId, index);
  }

  return {
    merkleRoot: tree.root,
    leafCount: values.length,
    proofFor(paymentRequestId: string): string[] {
      const index = indexByPaymentId.get(toPaymentBytes32(paymentRequestId));
      if (index === undefined) {
        throw new Error('paymentRequestId is not part of this receipt batch');
      }
      return [...tree.getProof(index)];
    },
  };
}
