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
