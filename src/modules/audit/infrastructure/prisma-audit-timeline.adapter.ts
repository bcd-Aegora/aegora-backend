import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import type { ApprovalStatus } from '../../approvals/domain/approval-status';
import type { Decision } from '../../policies/domain/decision';
import type { TransactionStatus } from '../../payments/domain/transaction-status';
import { parseTrustEvidence } from '../../preflight/domain/parse-trust-evidence';
import type { ReceiptAnchorStatus } from '../../receipts/domain/receipt-anchor-status';
import type { AuditTimelineInput } from '../domain/audit-timeline';
import type { AuditTimelinePort } from '../ports/audit-timeline.port';

@Injectable()
export class PrismaAuditTimelineAdapter implements AuditTimelinePort {
  constructor(private readonly prisma: PrismaService) {}

  async load(
    workspaceId: string,
    paymentRequestId: string,
  ): Promise<AuditTimelineInput | null> {
    const row = await this.prisma.paymentRequest.findFirst({
      where: { id: paymentRequestId, workspaceId },
      include: {
        decision: true,
        approval: true,
        transaction: true,
        receipt: true,
      },
    });
    if (!row) {
      return null;
    }

    return {
      paymentRequest: {
        id: row.id,
        workspaceId: row.workspaceId,
        agentId: row.agentId,
        amountBaseUnits: row.amountBaseUnits,
        asset: row.asset,
        network: row.network,
        providerId: row.providerId,
        requestFingerprint: row.requestFingerprint,
        correlationId: row.correlationId,
        createdAt: row.createdAt,
      },
      decision: row.decision
        ? {
            decision: row.decision.decision as Decision,
            reasonCodes: [...row.decision.reasonCodes],
            policyVersion: row.decision.policyVersion,
            policyHash: row.decision.policyHash,
            evaluatedAt: row.decision.evaluatedAt,
            trustEvidence: parseTrustEvidence(row.decision.trustEvidence),
          }
        : null,
      approval: row.approval
        ? {
            id: row.approval.id,
            status: row.approval.status as ApprovalStatus,
            decidedBySubject: row.approval.decidedBySubject,
            decidedAt: row.approval.decidedAt,
            expiresAt: row.approval.expiresAt,
            createdAt: row.approval.createdAt,
          }
        : null,
      transaction: row.transaction
        ? {
            id: row.transaction.id,
            status: row.transaction.status as TransactionStatus,
            settlementReference: row.transaction.settlementReference,
            failureDetail: row.transaction.failureDetail,
            submittedAt: row.transaction.submittedAt,
            completedAt: row.transaction.completedAt,
            createdAt: row.transaction.createdAt,
          }
        : null,
      receipt: row.receipt
        ? {
            id: row.receipt.id,
            receiptHash: row.receipt.receiptHash,
            anchorStatus: row.receipt.anchorStatus as ReceiptAnchorStatus,
            anchorReference: row.receipt.anchorReference,
            anchorDetail: row.receipt.anchorDetail,
            anchoredAt: row.receipt.anchoredAt,
            createdAt: row.receipt.createdAt,
          }
        : null,
    };
  }
}
