import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ChainUncertainError } from '../../../infrastructure/blockchain/chain.errors';
import { createEvidenceRegistryV2Adapter } from '../../../infrastructure/blockchain/v2/evidence-registry-v2.factory';
import type { EvidenceRegistryV2Adapter } from '../../../infrastructure/blockchain/v2/evidence-registry-v2.adapter';
import { buildReceiptBatch } from '../../../infrastructure/blockchain/v2/merkle-receipt-batch';
import { ReceiptAnchorStatuses } from '../domain/receipt-anchor-status';
import type {
  EvidenceAnchorContext,
  EvidenceAnchorPort,
  EvidenceAnchorResult,
  EvidenceBatchAnchor,
  EvidenceBatchEntry,
  EvidenceBatchResult,
  EvidenceProof,
} from '../ports/evidence-anchor.port';

/**
 * Protocol V2 on-chain evidence (`AegoraEvidenceRegistry.anchorReceipt`), selected by `EVIDENCE_ANCHOR_MODE=rpc-v2`.
 *
 * Config: BLOCKCHAIN_RPC_URL, CHAIN_ID, AEGORA_DEPLOYMENT_MANIFEST_PATH (schemaVersion 2),
 * EVIDENCE_ANCHOR_PRIVATE_KEY (must hold EVIDENCE_ANCHOR_ROLE), optional AEGORA_V2_DEPLOYMENT_BLOCK.
 *
 * Deliberately has no fallback to PAYMENT_AUTHORIZER_PRIVATE_KEY: evidence anchoring is its own role.
 * Missing or invalid config → UNANCHORED (no attempt). Chain errors → FAILED, with no invented tx hash.
 *
 * `EVIDENCE_ANCHOR_MODE=rpc-v2-batch` sends nothing per receipt. Receipts wait until `anchorBatch` writes one
 * Merkle root for all of them.
 */
@Injectable()
export class RpcEvidenceAnchorV2Adapter
  implements EvidenceAnchorPort, EvidenceBatchAnchor
{
  private adapter: EvidenceRegistryV2Adapter | null = null;
  private pending: Promise<EvidenceRegistryV2Adapter> | null = null;
  private injected: EvidenceRegistryV2Adapter | null = null;

  constructor(private readonly config: ConfigService) {}

  /** Test-only seam for an in-memory evidence adapter. */
  useAdapter(adapter: EvidenceRegistryV2Adapter): void {
    this.injected = adapter;
  }

  mode(): string {
    const configured = this.config.get<string>('EVIDENCE_ANCHOR_MODE');
    return configured?.trim().toLowerCase() === 'rpc-v2-batch'
      ? 'rpc-v2-batch'
      : 'rpc-v2';
  }

  async anchor(
    receiptHash: string,
    context?: EvidenceAnchorContext,
  ): Promise<EvidenceAnchorResult> {
    if (this.mode() === 'rpc-v2-batch') {
      return {
        status: ReceiptAnchorStatuses.UNANCHORED,
        reference: null,
        detail: 'Waiting for the next receipt batch',
      };
    }

    if (!context?.paymentRequestId) {
      return {
        status: ReceiptAnchorStatuses.UNANCHORED,
        reference: null,
        detail: 'paymentRequestId is required for rpc-v2 evidence anchoring',
      };
    }

    let evidence: EvidenceRegistryV2Adapter;
    try {
      evidence = await this.getAdapter();
    } catch (err) {
      return {
        status: ReceiptAnchorStatuses.UNANCHORED,
        reference: null,
        detail: safeMessage(
          err,
          'Protocol V2 evidence registry not configured',
        ),
      };
    }

    try {
      const result = await evidence.anchorReceipt({
        paymentRequestId: context.paymentRequestId,
        receiptHash,
      });
      return {
        status: ReceiptAnchorStatuses.ANCHORED,
        reference: result.txHash ?? `evidence-v2:existing:${receiptHash}`,
        detail: result.alreadyDone
          ? 'Receipt already anchored with an identical hash'
          : null,
      };
    } catch (err) {
      // Idempotent on retry: the outcome is unknown, so reconcile before treating it as a failed anchor.
      const prefix = err instanceof ChainUncertainError ? 'UNCERTAIN: ' : '';
      return {
        status: ReceiptAnchorStatuses.FAILED,
        reference: null,
        detail: `${prefix}${safeMessage(err, 'anchorReceipt failed')}`,
      };
    }
  }

  async anchorBatch(
    workspaceId: string,
    entries: readonly EvidenceBatchEntry[],
  ): Promise<EvidenceBatchResult> {
    let evidence: EvidenceRegistryV2Adapter;
    try {
      evidence = await this.getAdapter();
    } catch (err) {
      return {
        status: ReceiptAnchorStatuses.UNANCHORED,
        reference: null,
        merkleRoot: null,
        detail: safeMessage(
          err,
          'Protocol V2 evidence registry not configured',
        ),
      };
    }

    try {
      const batch = buildReceiptBatch(entries);
      const result = await evidence.anchorBatch({
        batchId: batchIdFor(workspaceId, batch.merkleRoot),
        workspaceId,
        merkleRoot: batch.merkleRoot,
        leafCount: batch.leafCount,
        manifestHash: manifestHashFor(entries),
      });
      return {
        status: ReceiptAnchorStatuses.ANCHORED,
        reference: result.txHash ?? `evidence-v2:existing:${batch.merkleRoot}`,
        merkleRoot: batch.merkleRoot,
        detail: null,
      };
    } catch (err) {
      // The batch id comes from the content, so retrying the same receipts is safe.
      const prefix = err instanceof ChainUncertainError ? 'UNCERTAIN: ' : '';
      return {
        status: ReceiptAnchorStatuses.FAILED,
        reference: null,
        merkleRoot: null,
        detail: `${prefix}${safeMessage(err, 'anchorReceiptBatch failed')}`,
      };
    }
  }

  async proveReceipt(
    workspaceId: string,
    entries: readonly EvidenceBatchEntry[],
    paymentRequestId: string,
  ): Promise<EvidenceProof> {
    const batch = buildReceiptBatch(entries);
    const proof = batch.proofFor(paymentRequestId);
    const target = entries.find(
      (e) => e.paymentRequestId === paymentRequestId,
    )!;

    let verifiedOnChain: boolean | null;
    try {
      const evidence = await this.getAdapter();
      verifiedOnChain = await evidence.verifyReceiptProof({
        batchId: batchIdFor(workspaceId, batch.merkleRoot),
        paymentRequestId,
        receiptHash: target.receiptHash,
        proof,
      });
    } catch {
      verifiedOnChain = null;
    }
    return { merkleRoot: batch.merkleRoot, proof, verifiedOnChain };
  }

  private async getAdapter(): Promise<EvidenceRegistryV2Adapter> {
    if (this.injected) return this.injected;
    if (this.adapter) return this.adapter;
    this.pending ??= createEvidenceRegistryV2Adapter({
      rpcUrl: required(this.config, 'BLOCKCHAIN_RPC_URL'),
      expectedChainId: Number(required(this.config, 'CHAIN_ID')),
      manifestPath: required(this.config, 'AEGORA_DEPLOYMENT_MANIFEST_PATH'),
      signerPrivateKey: required(this.config, 'EVIDENCE_ANCHOR_PRIVATE_KEY'),
      fromBlock: Number(
        this.config.get<string>('AEGORA_V2_DEPLOYMENT_BLOCK') ?? 0,
      ),
    })
      .then((adapter) => {
        this.adapter = adapter;
        return adapter;
      })
      .finally(() => {
        this.pending = null;
      });
    return this.pending;
  }
}

function batchIdFor(workspaceId: string, merkleRoot: string): string {
  return `${workspaceId}:${merkleRoot}`;
}

/** Commits to the list of receipts in a batch, independent of their order. */
function manifestHashFor(entries: readonly EvidenceBatchEntry[]): string {
  const lines = entries
    .map((e) => `${e.paymentRequestId}:${e.receiptHash}`)
    .sort();
  return createHash('sha256').update(lines.join('\n')).digest('hex');
}

function required(config: ConfigService, key: string): string {
  const value = config.get<string>(key)?.trim();
  if (!value) {
    throw new Error(`missing ${key}`);
  }
  return value;
}

function safeMessage(err: unknown, fallback: string): string {
  const message = err instanceof Error ? err.message : String(err);
  const safe = message.replace(/0x[a-fA-F0-9]{64}/g, '0x[redacted]');
  return safe || fallback;
}
