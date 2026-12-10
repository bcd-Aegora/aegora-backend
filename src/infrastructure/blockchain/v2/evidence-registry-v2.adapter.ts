import type { Contract } from 'ethers';
import { ChainConfigError, ChainRevertError } from '../chain.errors';
import type { ChainWriteResult } from '../chain.port';
import { toPaymentBytes32 } from '../chain-ids';
import type { ProtocolV2Writer } from './protocol-v2-writer';
import {
  normalizeBytes32Hash,
  toBatchBytes32,
  toWorkspaceBytes32,
} from './v2-ids';

const CONTRACT = 'AegoraEvidenceRegistry';

export type ReceiptAnchorInput = {
  /** Business key of the receipt (the payment request id); hashed to bytes32 like other V2 keys. */
  paymentRequestId: string;
  /** 32-byte receipt commitment, with or without `0x`. */
  receiptHash: string;
};

export type ReceiptBatchAnchorInput = {
  batchId: string;
  workspaceId: string;
  merkleRoot: string;
  leafCount: number;
  manifestHash: string;
};

/**
 * Protocol V2 evidence writes (`AegoraEvidenceRegistry`): keyed single receipts and Merkle batch roots.
 * Replays are idempotent (same key and same content → original event), and conflicting content fails closed.
 * The EVIDENCE_ANCHOR_ROLE signer is distinct from the registrar and authorizer keys.
 */
export class EvidenceRegistryV2Adapter {
  constructor(
    private readonly evidence: Contract,
    private readonly writer: ProtocolV2Writer,
  ) {}

  async anchorReceipt(input: ReceiptAnchorInput): Promise<ChainWriteResult> {
    const key = toPaymentBytes32(input.paymentRequestId);
    const receiptHash = normalizeBytes32Hash(input.receiptHash, 'receiptHash');
    const current = await this.evidence.getReceipt(key);
    if (Number(current.anchoredAt) !== 0) {
      if (String(current.receiptHash).toLowerCase() !== receiptHash) {
        throw new ChainRevertError(
          'Registry: receipt key exists with a different hash',
          CONTRACT,
          'anchorReceipt',
        );
      }
      return this.writer.findEvent(
        this.evidence,
        'ReceiptAnchored',
        [key],
        (args) => String(args.receiptHash).toLowerCase() === receiptHash,
      );
    }
    return this.writer.send(this.evidence, CONTRACT, 'anchorReceipt', [
      key,
      receiptHash,
    ]);
  }

  async getReceipt(paymentRequestId: string): Promise<{
    receiptHash: string;
    anchoredAt: bigint;
    anchoredBy: string;
  }> {
    const receipt = await this.evidence.getReceipt(
      toPaymentBytes32(paymentRequestId),
    );
    return {
      receiptHash: String(receipt.receiptHash),
      anchoredAt: BigInt(receipt.anchoredAt),
      anchoredBy: String(receipt.anchoredBy),
    };
  }

  async anchorBatch(input: ReceiptBatchAnchorInput): Promise<ChainWriteResult> {
    const batchId = toBatchBytes32(input.batchId);
    const workspaceId = toWorkspaceBytes32(input.workspaceId);
    const merkleRoot = normalizeBytes32Hash(input.merkleRoot, 'merkleRoot');
    const manifestHash = normalizeBytes32Hash(
      input.manifestHash,
      'manifestHash',
    );
    if (
      !Number.isInteger(input.leafCount) ||
      input.leafCount <= 0 ||
      input.leafCount > 0xffff_ffff
    ) {
      throw new ChainConfigError('leafCount must be a positive uint32');
    }

    const existing = await this.evidence.getBatch(batchId);
    if (Number(existing.anchoredAt) !== 0) {
      const identical =
        String(existing.workspaceId).toLowerCase() === workspaceId &&
        String(existing.merkleRoot).toLowerCase() === merkleRoot &&
        Number(existing.leafCount) === input.leafCount &&
        String(existing.manifestHash).toLowerCase() === manifestHash;
      if (!identical) {
        throw new ChainRevertError(
          'Registry: batch id exists with different content',
          CONTRACT,
          'anchorReceiptBatch',
        );
      }
      return this.writer.findEvent(
        this.evidence,
        'ReceiptBatchAnchored',
        [batchId, workspaceId],
        (args) => String(args.merkleRoot).toLowerCase() === merkleRoot,
      );
    }
    return this.writer.send(this.evidence, CONTRACT, 'anchorReceiptBatch', [
      batchId,
      workspaceId,
      merkleRoot,
      input.leafCount,
      manifestHash,
    ]);
  }

  async getBatch(batchId: string): Promise<{
    workspaceId: string;
    merkleRoot: string;
    leafCount: number;
    manifestHash: string;
    anchoredAt: bigint;
  }> {
    const batch = await this.evidence.getBatch(toBatchBytes32(batchId));
    return {
      workspaceId: String(batch.workspaceId),
      merkleRoot: String(batch.merkleRoot),
      leafCount: Number(batch.leafCount),
      manifestHash: String(batch.manifestHash),
      anchoredAt: BigInt(batch.anchoredAt),
    };
  }

  /** On-chain verification: true only when `proof` ties the receipt leaf to the batch root. */
  async verifyReceiptProof(input: {
    batchId: string;
    paymentRequestId: string;
    receiptHash: string;
    proof: readonly string[];
  }): Promise<boolean> {
    return Boolean(
      await this.evidence.verifyReceiptProof(
        toBatchBytes32(input.batchId),
        toPaymentBytes32(input.paymentRequestId),
        normalizeBytes32Hash(input.receiptHash, 'receiptHash'),
        [...input.proof],
      ),
    );
  }
}
