import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ChainUncertainError } from '../../../infrastructure/blockchain/chain.errors';
import { createEvidenceRegistryV2Adapter } from '../../../infrastructure/blockchain/v2/evidence-registry-v2.factory';
import type { EvidenceRegistryV2Adapter } from '../../../infrastructure/blockchain/v2/evidence-registry-v2.adapter';
import { ReceiptAnchorStatuses } from '../domain/receipt-anchor-status';
import type {
  EvidenceAnchorContext,
  EvidenceAnchorPort,
  EvidenceAnchorResult,
} from '../ports/evidence-anchor.port';

/**
 * Protocol V2 on-chain evidence (`AegoraEvidenceRegistry.anchorReceipt`), selected by `EVIDENCE_ANCHOR_MODE=rpc-v2`.
 *
 * Config: BLOCKCHAIN_RPC_URL, CHAIN_ID, AEGORA_DEPLOYMENT_MANIFEST_PATH (schemaVersion 2),
 * EVIDENCE_ANCHOR_PRIVATE_KEY (must hold EVIDENCE_ANCHOR_ROLE), optional AEGORA_V2_DEPLOYMENT_BLOCK.
 *
 * Deliberately has no fallback to PAYMENT_AUTHORIZER_PRIVATE_KEY: evidence anchoring is its own role.
 * Missing or invalid config → UNANCHORED (no attempt). Chain errors → FAILED, with no invented tx hash.
 */
@Injectable()
export class RpcEvidenceAnchorV2Adapter implements EvidenceAnchorPort {
  private adapter: EvidenceRegistryV2Adapter | null = null;
  private pending: Promise<EvidenceRegistryV2Adapter> | null = null;
  private injected: EvidenceRegistryV2Adapter | null = null;

  constructor(private readonly config: ConfigService) {}

  /** Test-only seam for an in-memory evidence adapter. */
  useAdapter(adapter: EvidenceRegistryV2Adapter): void {
    this.injected = adapter;
  }

  mode(): string {
    return 'rpc-v2';
  }

  async anchor(
    receiptHash: string,
    context?: EvidenceAnchorContext,
  ): Promise<EvidenceAnchorResult> {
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
