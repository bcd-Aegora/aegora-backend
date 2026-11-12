import { Inject, Injectable } from '@nestjs/common';
import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';
import type { WorkspaceAccess } from '../identity/ports/workspace-access.port';
import { WORKSPACE_ACCESS } from '../identity/ports/workspace-access.port';
import { WorkspacePermissions } from '../identity/workspace-permissions';
import type { Decision } from '../policies/domain/decision';
import { computeReceiptHash } from './domain/receipt-hash';
import type { ReceiptRecord } from './domain/receipt';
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
  ) {}

  /**
   * Idempotent: concurrent/replay settle returns the existing receipt for the payment request.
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

    return this.receipts.create({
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
}
