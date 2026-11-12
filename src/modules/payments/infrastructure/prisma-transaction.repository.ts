import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import type { TransactionRecord } from '../domain/transaction';
import type { TransactionStatus } from '../domain/transaction-status';
import type {
  CompleteTransactionInput,
  CreateTransactionInput,
  TransactionRepository,
} from '../ports/transaction.repository';

@Injectable()
export class PrismaTransactionRepository implements TransactionRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findByPaymentRequestId(
    paymentRequestId: string,
  ): Promise<TransactionRecord | null> {
    const row = await this.prisma.transaction.findUnique({
      where: { paymentRequestId },
    });
    return row ? toRecord(row) : null;
  }

  async findById(id: string): Promise<TransactionRecord | null> {
    const row = await this.prisma.transaction.findUnique({ where: { id } });
    return row ? toRecord(row) : null;
  }

  async listByWorkspace(workspaceId: string): Promise<TransactionRecord[]> {
    const rows = await this.prisma.transaction.findMany({
      where: { workspaceId },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map(toRecord);
  }

  async create(input: CreateTransactionInput): Promise<TransactionRecord> {
    try {
      const row = await this.prisma.transaction.create({
        data: {
          workspaceId: input.workspaceId,
          agentId: input.agentId,
          paymentRequestId: input.paymentRequestId,
          amountBaseUnits: input.amountBaseUnits,
          asset: input.asset,
          network: input.network,
          providerId: input.providerId,
          createdBySubject: input.createdBySubject,
          correlationId: input.correlationId,
        },
      });
      return toRecord(row);
    } catch {
      const existing = await this.findByPaymentRequestId(input.paymentRequestId);
      if (existing) {
        return existing;
      }
      throw new Error('Failed to create transaction');
    }
  }

  async markSubmitted(
    id: string,
    submittedAt: Date,
  ): Promise<TransactionRecord | null> {
    try {
      const row = await this.prisma.transaction.update({
        where: { id },
        data: {
          status: 'SUBMITTED',
          submittedAt,
        },
      });
      return toRecord(row);
    } catch {
      return null;
    }
  }

  async complete(
    input: CompleteTransactionInput,
  ): Promise<TransactionRecord | null> {
    try {
      const row = await this.prisma.transaction.update({
        where: { id: input.id },
        data: {
          status: input.status,
          settlementReference: input.settlementReference,
          failureDetail: input.failureDetail,
          completedAt: input.completedAt,
        },
      });
      return toRecord(row);
    } catch {
      return null;
    }
  }
}

function toRecord(row: {
  id: string;
  workspaceId: string;
  agentId: string;
  paymentRequestId: string;
  amountBaseUnits: string;
  asset: string;
  network: string;
  providerId: string;
  status: TransactionStatus;
  settlementReference: string | null;
  failureDetail: string | null;
  createdBySubject: string;
  correlationId: string | null;
  submittedAt: Date | null;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}): TransactionRecord {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    agentId: row.agentId,
    paymentRequestId: row.paymentRequestId,
    amountBaseUnits: row.amountBaseUnits,
    asset: row.asset,
    network: row.network,
    providerId: row.providerId,
    status: row.status,
    settlementReference: row.settlementReference,
    failureDetail: row.failureDetail,
    createdBySubject: row.createdBySubject,
    correlationId: row.correlationId,
    submittedAt: row.submittedAt,
    completedAt: row.completedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
