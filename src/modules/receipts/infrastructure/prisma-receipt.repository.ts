import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import type { Decision } from '../../policies/domain/decision';
import type { ReceiptAnchorStatus } from '../domain/receipt-anchor-status';
import type { ReceiptRecord } from '../domain/receipt';
import type {
  CreateReceiptInput,
  ReceiptRepository,
  UpdateReceiptAnchorInput,
  UpdateReceiptBatchInput,
} from '../ports/receipt.repository';

type ReceiptRow = {
  id: string;
  workspaceId: string;
  agentId: string;
  paymentRequestId: string;
  transactionId: string;
  receiptHash: string;
  requestFingerprint: string;
  policyVersion: number;
  policyHash: string;
  decision: Decision;
  reasonCodes: string[];
  approvalId: string | null;
  settlementReference: string | null;
  amountBaseUnits: string;
  asset: string;
  network: string;
  providerId: string;
  correlationId: string | null;
  anchorStatus: ReceiptAnchorStatus;
  anchorReference: string | null;
  anchorDetail: string | null;
  anchoredAt: Date | null;
  createdAt: Date;
};

@Injectable()
export class PrismaReceiptRepository implements ReceiptRepository {
  constructor(private readonly prisma: PrismaService) {}

  async create(input: CreateReceiptInput): Promise<ReceiptRecord> {
    try {
      const row = await this.prisma.receipt.create({
        data: {
          workspaceId: input.workspaceId,
          agentId: input.agentId,
          paymentRequestId: input.paymentRequestId,
          transactionId: input.transactionId,
          receiptHash: input.receiptHash,
          requestFingerprint: input.requestFingerprint,
          policyVersion: input.policyVersion,
          policyHash: input.policyHash,
          decision: input.decision,
          reasonCodes: [...input.reasonCodes],
          approvalId: input.approvalId,
          settlementReference: input.settlementReference,
          amountBaseUnits: input.amountBaseUnits,
          asset: input.asset,
          network: input.network,
          providerId: input.providerId,
          correlationId: input.correlationId,
        },
      });
      return mapRow(row);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const existing = await this.findByPaymentRequestId(
          input.paymentRequestId,
        );
        if (existing) {
          return existing;
        }
      }
      throw error;
    }
  }

  async updateAnchor(
    input: UpdateReceiptAnchorInput,
  ): Promise<ReceiptRecord | null> {
    try {
      const row = await this.prisma.receipt.update({
        where: { id: input.id },
        data: {
          anchorStatus: input.anchorStatus,
          anchorReference: input.anchorReference,
          anchorDetail: input.anchorDetail,
          anchoredAt: input.anchoredAt,
        },
      });
      return mapRow(row);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2025'
      ) {
        return null;
      }
      throw error;
    }
  }

  async updateBatchAnchor(input: UpdateReceiptBatchInput): Promise<number> {
    const result = await this.prisma.receipt.updateMany({
      where: { id: { in: [...input.ids] }, anchorStatus: { not: 'ANCHORED' } },
      data: {
        anchorStatus: input.anchorStatus,
        anchorReference: input.anchorReference,
        anchorDetail: input.anchorDetail,
        anchoredAt: input.anchoredAt,
      },
    });
    return result.count;
  }

  async findById(id: string): Promise<ReceiptRecord | null> {
    const row = await this.prisma.receipt.findUnique({ where: { id } });
    return row ? mapRow(row) : null;
  }

  async findByPaymentRequestId(
    paymentRequestId: string,
  ): Promise<ReceiptRecord | null> {
    const row = await this.prisma.receipt.findUnique({
      where: { paymentRequestId },
    });
    return row ? mapRow(row) : null;
  }

  async findByTransactionId(
    transactionId: string,
  ): Promise<ReceiptRecord | null> {
    const row = await this.prisma.receipt.findUnique({
      where: { transactionId },
    });
    return row ? mapRow(row) : null;
  }

  async listByWorkspace(workspaceId: string): Promise<ReceiptRecord[]> {
    const rows = await this.prisma.receipt.findMany({
      where: { workspaceId },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map(mapRow);
  }
}

function mapRow(row: ReceiptRow): ReceiptRecord {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    agentId: row.agentId,
    paymentRequestId: row.paymentRequestId,
    transactionId: row.transactionId,
    receiptHash: row.receiptHash,
    requestFingerprint: row.requestFingerprint,
    policyVersion: row.policyVersion,
    policyHash: row.policyHash,
    decision: row.decision,
    reasonCodes: [...row.reasonCodes],
    approvalId: row.approvalId,
    settlementReference: row.settlementReference,
    amountBaseUnits: row.amountBaseUnits,
    asset: row.asset,
    network: row.network,
    providerId: row.providerId,
    correlationId: row.correlationId,
    anchorStatus: row.anchorStatus,
    anchorReference: row.anchorReference,
    anchorDetail: row.anchorDetail,
    anchoredAt: row.anchoredAt,
    createdAt: row.createdAt,
  };
}
