import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import type {
  ChainSyncJobStore,
  ChainSyncStoredJob,
  CreateChainSyncJobInput,
  FindLatestChainSyncJobInput,
} from '../ports/chain-sync-job.store';

@Injectable()
export class PrismaChainSyncJobStore implements ChainSyncJobStore {
  constructor(private readonly prisma: PrismaService) {}

  async create(input: CreateChainSyncJobInput): Promise<ChainSyncStoredJob> {
    return this.prisma.$transaction(async (tx) => {
      if (input.supersedeSameOperation) {
        await tx.chainSyncJob.updateMany({
          where: {
            // Provider keys are unique only within a workspace.
            workspaceId: input.workspaceId,
            entityType: input.entityType,
            entityId: input.entityId,
            operation: input.operation,
            status: { in: ['PENDING', 'FAILED', 'PROCESSING'] },
          },
          data: {
            status: 'SUPERSEDED',
            processedAt: new Date(),
            lastError: 'Superseded by a newer lifecycle write',
          },
        });
      }

      const row = await tx.chainSyncJob.create({
        data: {
          workspaceId: input.workspaceId,
          entityType: input.entityType,
          entityId: input.entityId,
          operation: input.operation,
          payload: (input.payload ?? {}) as Prisma.InputJsonValue,
          status: 'PENDING',
        },
      });
      return toStored(row);
    });
  }

  async findById(id: string): Promise<ChainSyncStoredJob | null> {
    const row = await this.prisma.chainSyncJob.findUnique({ where: { id } });
    return row ? toStored(row) : null;
  }

  async findLatest(
    input: FindLatestChainSyncJobInput,
  ): Promise<ChainSyncStoredJob | null> {
    const row = await this.prisma.chainSyncJob.findFirst({
      where: {
        workspaceId: input.workspaceId,
        entityType: input.entityType,
        entityId: input.entityId,
        operation: input.operation,
        status: input.statuses ? { in: input.statuses } : { not: 'SUPERSEDED' },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    return row ? toStored(row) : null;
  }

  async claimForProcessing(id: string): Promise<ChainSyncStoredJob | null> {
    const updated = await this.prisma.chainSyncJob.updateMany({
      where: {
        id,
        status: { in: ['PENDING', 'FAILED', 'PROCESSING'] },
      },
      data: {
        status: 'PROCESSING',
        attemptCount: { increment: 1 },
      },
    });
    if (updated.count === 0) {
      return null;
    }
    const row = await this.prisma.chainSyncJob.findUnique({ where: { id } });
    return row ? toStored(row) : null;
  }

  async markSucceeded(id: string, txHash: string | null): Promise<void> {
    // Ignore if a newer job superseded this row while the chain call ran.
    await this.prisma.chainSyncJob.updateMany({
      where: { id, status: 'PROCESSING' },
      data: {
        status: 'SUCCEEDED',
        txHash,
        lastError: null,
        processedAt: new Date(),
      },
    });
  }

  async markFailed(id: string, error: string): Promise<void> {
    await this.prisma.chainSyncJob.updateMany({
      where: { id, status: 'PROCESSING' },
      data: {
        status: 'FAILED',
        lastError: error.slice(0, 2000),
        processedAt: new Date(),
      },
    });
  }

  async markRetrying(id: string, error: string): Promise<void> {
    await this.prisma.chainSyncJob.updateMany({
      where: { id, status: 'PROCESSING' },
      data: { status: 'PENDING', lastError: error.slice(0, 2000) },
    });
  }

  async markSkipped(id: string, detail: string): Promise<void> {
    await this.prisma.chainSyncJob.updateMany({
      where: { id, status: 'PROCESSING' },
      data: {
        status: 'SKIPPED',
        lastError: detail.slice(0, 2000),
        processedAt: new Date(),
      },
    });
  }
}

function toStored(row: {
  id: string;
  workspaceId: string;
  entityType: ChainSyncStoredJob['entityType'];
  entityId: string;
  operation: ChainSyncStoredJob['operation'];
  payload: Prisma.JsonValue;
  status:
    | 'PENDING'
    | 'PROCESSING'
    | 'SUCCEEDED'
    | 'FAILED'
    | 'SUPERSEDED'
    | 'SKIPPED';
  attemptCount: number;
  lastError: string | null;
  txHash: string | null;
}): ChainSyncStoredJob {
  const payload =
    row.payload &&
    typeof row.payload === 'object' &&
    !Array.isArray(row.payload)
      ? (row.payload as Record<string, unknown>)
      : {};
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    entityType: row.entityType,
    entityId: row.entityId,
    operation: row.operation,
    payload,
    status: row.status,
    attemptCount: row.attemptCount,
    lastError: row.lastError,
    txHash: row.txHash,
  };
}
