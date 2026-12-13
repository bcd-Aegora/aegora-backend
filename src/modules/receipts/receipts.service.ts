import { Inject, Injectable, Optional } from '@nestjs/common';
import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';
import type { WorkspaceAccess } from '../identity/ports/workspace-access.port';
import { WORKSPACE_ACCESS } from '../identity/ports/workspace-access.port';
import { WorkspacePermissions } from '../identity/workspace-permissions';
import type { Decision } from '../policies/domain/decision';
import { computeReceiptHash } from './domain/receipt-hash';
import { ReceiptAnchorStatuses } from './domain/receipt-anchor-status';
import type { ReceiptRecord } from './domain/receipt';
import {
  EVIDENCE_ANCHOR_PORT,
  type EvidenceAnchorPort,
  type EvidenceBatchAnchor,
  type EvidenceProof,
} from './ports/evidence-anchor.port';
import {
  RECEIPT_REPOSITORY,
  type ReceiptRepository,
} from './ports/receipt.repository';

export type IssueReceiptCommand = {
  workspaceId: string;
  agentId: string;
  paymentRequestId: string;
  transactionId: string;
  requestFingerprint: string;
  policyVersion: number;
  policyHash: string;
  decision: Decision;
  reasonCodes: readonly string[];
  approvalId: string | null;
  settlementReference: string | null;
  amountBaseUnits: string;
  asset: string;
  network: string;
  providerId: string;
  correlationId: string | null;
};

/** Most receipts written under one Merkle root. */
const MAX_BATCH_SIZE = 200;
/** Marks a receipt as part of a batch: `batch:<merkleRoot>`, stored in `anchorDetail`. */
const BATCH_PREFIX = 'batch:';

export type ReceiptBatchSummary = {
  status: ReceiptRecord['anchorStatus'] | 'NOTHING_PENDING';
  count: number;
  merkleRoot: string | null;
  reference: string | null;
  detail: string | null;
};

export type ReceiptProof = EvidenceProof & {
  receiptHash: string;
  paymentRequestId: string;
  leafCount: number;
  reference: string | null;
};

@Injectable()
export class ReceiptsService {
  constructor(
    @Inject(RECEIPT_REPOSITORY) private readonly receipts: ReceiptRepository,
    @Inject(WORKSPACE_ACCESS) private readonly workspaceAccess: WorkspaceAccess,
    @Optional()
    @Inject(EVIDENCE_ANCHOR_PORT)
    private readonly evidenceAnchor?: EvidenceAnchorPort,
  ) {}

  /**
   * Idempotent: concurrent/replay settle returns the existing receipt for the payment request.
   * Fresh receipts attempt evidence anchoring; settle never fails solely because anchor failed.
   */
  async issue(command: IssueReceiptCommand): Promise<ReceiptRecord> {
    const existing = await this.receipts.findByPaymentRequestId(
      command.paymentRequestId,
    );
    if (existing) {
      return existing;
    }

    const receiptHash = computeReceiptHash({
      paymentRequestId: command.paymentRequestId,
      transactionId: command.transactionId,
      requestFingerprint: command.requestFingerprint,
      policyVersion: command.policyVersion,
      policyHash: command.policyHash,
      decision: command.decision,
      reasonCodes: command.reasonCodes,
      approvalId: command.approvalId,
      settlementReference: command.settlementReference,
      amountBaseUnits: command.amountBaseUnits,
      asset: command.asset,
      network: command.network,
      providerId: command.providerId,
      correlationId: command.correlationId,
    });

    const created = await this.receipts.create({
      workspaceId: command.workspaceId,
      agentId: command.agentId,
      paymentRequestId: command.paymentRequestId,
      transactionId: command.transactionId,
      receiptHash,
      requestFingerprint: command.requestFingerprint,
      policyVersion: command.policyVersion,
      policyHash: command.policyHash,
      decision: command.decision,
      reasonCodes: command.reasonCodes,
      approvalId: command.approvalId,
      settlementReference: command.settlementReference,
      amountBaseUnits: command.amountBaseUnits,
      asset: command.asset,
      network: command.network,
      providerId: command.providerId,
      correlationId: command.correlationId,
    });

    // Race: another writer may have won create; only the first row should anchor.
    if (created.anchorStatus !== ReceiptAnchorStatuses.UNANCHORED) {
      return created;
    }

    return this.applyAnchor(created);
  }

  async getById(
    workspaceId: string,
    userSubject: string,
    receiptId: string,
  ): Promise<ReceiptRecord> {
    await this.workspaceAccess.assertCan(
      userSubject,
      workspaceId,
      WorkspacePermissions.PAYMENTS_READ,
    );
    const row = await this.receipts.findById(receiptId);
    if (!row || row.workspaceId !== workspaceId) {
      throw new AppError(
        ErrorCodes.RECEIPT_NOT_FOUND,
        'Receipt not found',
        404,
      );
    }
    return row;
  }

  async getByPaymentRequestId(
    workspaceId: string,
    userSubject: string,
    paymentRequestId: string,
  ): Promise<ReceiptRecord> {
    await this.workspaceAccess.assertCan(
      userSubject,
      workspaceId,
      WorkspacePermissions.PAYMENTS_READ,
    );
    const row = await this.receipts.findByPaymentRequestId(paymentRequestId);
    if (!row || row.workspaceId !== workspaceId) {
      throw new AppError(
        ErrorCodes.RECEIPT_NOT_FOUND,
        'Receipt not found',
        404,
      );
    }
    return row;
  }

  async list(
    workspaceId: string,
    userSubject: string,
  ): Promise<ReceiptRecord[]> {
    await this.workspaceAccess.assertCan(
      userSubject,
      workspaceId,
      WorkspacePermissions.PAYMENTS_READ,
    );
    return this.receipts.listByWorkspace(workspaceId);
  }

  /** Writes one Merkle root for the oldest receipts that are not anchored yet. */
  async anchorPending(
    workspaceId: string,
    userSubject: string,
  ): Promise<ReceiptBatchSummary> {
    await this.workspaceAccess.assertCan(
      userSubject,
      workspaceId,
      WorkspacePermissions.CHAIN_SYNC_MANAGE,
    );
    const batcher = this.requireBatcher();

    const pending = (await this.receipts.listByWorkspace(workspaceId))
      .filter((r) => r.anchorStatus !== ReceiptAnchorStatuses.ANCHORED)
      .reverse()
      .slice(0, MAX_BATCH_SIZE);
    if (pending.length === 0) {
      return {
        status: 'NOTHING_PENDING',
        count: 0,
        merkleRoot: null,
        reference: null,
        detail: null,
      };
    }

    const result = await batcher.anchorBatch(workspaceId, pending);
    const anchored = result.status === ReceiptAnchorStatuses.ANCHORED;
    await this.receipts.updateBatchAnchor({
      ids: pending.map((r) => r.id),
      anchorStatus: result.status,
      anchorReference: result.reference,
      anchorDetail: anchored
        ? `${BATCH_PREFIX}${result.merkleRoot}`
        : result.detail,
      anchoredAt: anchored ? new Date() : null,
    });
    return {
      status: result.status,
      count: pending.length,
      merkleRoot: result.merkleRoot,
      reference: result.reference,
      detail: result.detail,
    };
  }

  /** The Merkle proof that one receipt belongs to an anchored batch. */
  async getProof(
    workspaceId: string,
    userSubject: string,
    receiptId: string,
  ): Promise<ReceiptProof> {
    const row = await this.getById(workspaceId, userSubject, receiptId);
    const detail = row.anchorDetail;
    if (
      row.anchorStatus !== ReceiptAnchorStatuses.ANCHORED ||
      !detail?.startsWith(BATCH_PREFIX)
    ) {
      throw new AppError(
        ErrorCodes.RECEIPT_PROOF_NOT_AVAILABLE,
        'This receipt is not part of an anchored batch',
        404,
      );
    }
    const batcher = this.requireBatcher();
    const members = (await this.receipts.listByWorkspace(workspaceId)).filter(
      (r) => r.anchorDetail === detail,
    );
    const proof = await batcher.proveReceipt(
      workspaceId,
      members,
      row.paymentRequestId,
    );
    // A different root means a receipt in the batch changed or went missing.
    if (`${BATCH_PREFIX}${proof.merkleRoot}` !== detail) {
      throw new AppError(
        ErrorCodes.RECEIPT_PROOF_NOT_AVAILABLE,
        'The stored receipts no longer match the anchored batch',
        409,
      );
    }
    return {
      ...proof,
      receiptHash: row.receiptHash,
      paymentRequestId: row.paymentRequestId,
      leafCount: members.length,
      reference: row.anchorReference,
    };
  }

  private requireBatcher(): EvidenceBatchAnchor {
    if (this.evidenceAnchor?.mode() !== 'rpc-v2-batch') {
      throw new AppError(
        ErrorCodes.RECEIPT_BATCHING_DISABLED,
        'Receipt batching needs EVIDENCE_ANCHOR_MODE=rpc-v2-batch',
        409,
      );
    }
    return this.evidenceAnchor as EvidenceAnchorPort & EvidenceBatchAnchor;
  }

  private async applyAnchor(row: ReceiptRecord): Promise<ReceiptRecord> {
    if (!this.evidenceAnchor) {
      return row;
    }

    const result = await this.evidenceAnchor.anchor(row.receiptHash, {
      paymentRequestId: row.paymentRequestId,
    });
    const anchoredAt =
      result.status === ReceiptAnchorStatuses.ANCHORED ? new Date() : null;
    const updated = await this.receipts.updateAnchor({
      id: row.id,
      anchorStatus: result.status,
      anchorReference: result.reference,
      anchorDetail: result.detail,
      anchoredAt,
    });
    return updated ?? row;
  }
}
