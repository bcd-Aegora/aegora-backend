import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import type {
  OpsActivityReader,
  OpsChainSyncSummary,
  OpsPaymentSummary,
} from '../ports/ops-activity.reader';

/** Matches the chain-sync recovery view: open jobs untouched this long are stuck. */
export const STUCK_JOB_MS = 5 * 60 * 1000;

/** Read-only aggregates for the status page; never writes. */
@Injectable()
export class PrismaOpsActivityReader implements OpsActivityReader {
  constructor(private readonly prisma: PrismaService) {}

  async chainSync(
    workspaceId: string,
    now: Date,
  ): Promise<OpsChainSyncSummary> {
    const open = {
      in: ['PENDING', 'PROCESSING'] as ('PENDING' | 'PROCESSING')[],
    };
    const [counts, stuck, oldest] = await Promise.all([
      this.prisma.chainSyncJob.groupBy({
        by: ['status'],
        where: {
          workspaceId,
          status: { in: ['PENDING', 'PROCESSING', 'FAILED'] },
        },
        _count: { _all: true },
      }),
      this.prisma.chainSyncJob.count({
        where: {
          workspaceId,
          status: open,
          updatedAt: { lt: new Date(now.getTime() - STUCK_JOB_MS) },
        },
      }),
      this.prisma.chainSyncJob.findFirst({
        where: { workspaceId, status: open },
        orderBy: { createdAt: 'asc' },
        select: { createdAt: true },
      }),
    ]);
    const count = (status: string) =>
      counts.find((c) => c.status === status)?._count._all ?? 0;
    return {
      pending: count('PENDING'),
      processing: count('PROCESSING'),
      failed: count('FAILED'),
      stuck,
      oldestOpenCreatedAt: oldest?.createdAt ?? null,
    };
  }

  async payments(workspaceId: string, since: Date): Promise<OpsPaymentSummary> {
    const [counts, uncertain] = await Promise.all([
      this.prisma.transaction.groupBy({
        by: ['status'],
        where: { workspaceId, createdAt: { gte: since } },
        _count: { _all: true },
      }),
      // Unknown outcomes need attention however old they are.
      this.prisma.transaction.findMany({
        where: { workspaceId, status: 'UNCERTAIN' },
        orderBy: { createdAt: 'desc' },
        take: 10,
        select: {
          id: true,
          paymentRequestId: true,
          amountBaseUnits: true,
          asset: true,
          createdAt: true,
        },
      }),
    ]);
    const count = (status: string) =>
      counts.find((c) => c.status === status)?._count._all ?? 0;
    return {
      byStatus: {
        CREATED: count('CREATED'),
        SUBMITTED: count('SUBMITTED'),
        SETTLED: count('SETTLED'),
        FAILED: count('FAILED'),
        UNCERTAIN: count('UNCERTAIN'),
      },
      uncertain,
    };
  }
}
