import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import type { Decision } from '../../policies/domain/decision';
import type { TransactionRecord } from '../domain/transaction';
import type { TransactionStatus } from '../domain/transaction-status';
import type {
  CompleteTransactionInput,
  CreateTransactionInput,
  TransactionRepository,
} from '../ports/transaction.repository';

const decisionInclude = {
  paymentRequest: {
    include: {
      decision: true,
      approval: true,
    },
  },
} as const;

@Injectable()
export class PrismaTransactionRepository implements TransactionRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findByPaymentRequestId(
    paymentRequestId: string,
  ): Promise<TransactionRecord | null> {
    const row = await this.prisma.transaction.findUnique({
      where: { paymentRequestId },
      include: decisionInclude,
    });
    return row ? toRecord(row) : null;
  }

  async findById(id: string): Promise<TransactionRecord | null> {
    const row = await this.prisma.transaction.findUnique({
      where: { id },
      include: decisionInclude,
    });
    return row ? toRecord(row) : null;
  }

  async listByWorkspace(workspaceId: string): Promise<TransactionRecord[]> {
    const rows = await this.prisma.transaction.findMany({
      where: { workspaceId },
      orderBy: { createdAt: 'desc' },
      include: decisionInclude,
    });
    return rows.map(toRecord);
  }

  async listUnfinished(input: {
    submittedBefore: Date;
    createdAfter: Date | null;
    limit: number;
  }): Promise<TransactionRecord[]> {
    const rows = await this.prisma.transaction.findMany({
      where: {
        status: { in: ['SUBMITTED', 'UNCERTAIN'] },
        submittedAt: { lte: input.submittedBefore },
        ...(input.createdAfter
          ? { createdAt: { gt: input.createdAfter } }
          : {}),
      },
      orderBy: { createdAt: 'asc' },
      take: input.limit,
      include: decisionInclude,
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
        include: decisionInclude,
      });
      return toRecord(row);
    } catch {
      const existing = await this.findByPaymentRequestId(
        input.paymentRequestId,
      );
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
    // Conditional, so only one of two concurrent settles goes on to pay.
    const { count } = await this.prisma.transaction.updateMany({
      where: { id, status: 'CREATED' },
      data: { status: 'SUBMITTED', submittedAt },
    });
    return count === 1 ? this.findById(id) : null;
  }

  async complete(
    input: CompleteTransactionInput,
  ): Promise<TransactionRecord | null> {
    // Conditional, so two writers cannot both finish the same transaction.
    const { count } = await this.prisma.transaction.updateMany({
      where: { id: input.id, status: { notIn: ['SETTLED', 'FAILED'] } },
      data: {
        status: input.status,
        settlementReference: input.settlementReference,
        failureDetail: input.failureDetail,
        completedAt: input.completedAt,
      },
    });
    return count === 1 ? this.findById(input.id) : null;
  }
}

type PrismaTxRow = {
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
  paymentRequest?: {
    decision: {
      decision: string;
      reasonCodes: string[];
      policyVersion: number;
      policyHash: string;
    } | null;
    approval: { id: string } | null;
  } | null;
};

function toRecord(row: PrismaTxRow): TransactionRecord {
  const decision = row.paymentRequest?.decision ?? null;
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
    decision: (decision?.decision as Decision | undefined) ?? null,
    reasonCodes: decision?.reasonCodes ?? [],
    policyVersion: decision?.policyVersion ?? null,
    policyHash: decision?.policyHash ?? null,
    approvalId: row.paymentRequest?.approval?.id ?? null,
  };
}
