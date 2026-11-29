import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import type { ServiceMetricRecord } from '../domain/service-metric';
import type { ServiceMetricsPort } from '../ports/service-metrics.port';

@Injectable()
export class PrismaServiceMetricsAdapter implements ServiceMetricsPort {
  constructor(private readonly prisma: PrismaService) {}

  async recordOutcome(input: {
    workspaceId: string;
    providerKey: string;
    outcome: 'SETTLED' | 'FAILED';
    at?: Date;
  }): Promise<ServiceMetricRecord> {
    const now = input.at ?? new Date();
    const settledInc = input.outcome === 'SETTLED' ? 1 : 0;
    const failedInc = input.outcome === 'FAILED' ? 1 : 0;
    const row = await this.prisma.serviceMetric.upsert({
      where: {
        workspaceId_providerKey: {
          workspaceId: input.workspaceId,
          providerKey: input.providerKey,
        },
      },
      create: {
        workspaceId: input.workspaceId,
        providerKey: input.providerKey,
        settledCount: settledInc,
        failedCount: failedInc,
        lastOutcomeAt: now,
      },
      update: {
        settledCount: { increment: settledInc },
        failedCount: { increment: failedInc },
        lastOutcomeAt: now,
      },
    });
    return mapRow(row);
  }

  async findByProviderKey(
    workspaceId: string,
    providerKey: string,
  ): Promise<ServiceMetricRecord | null> {
    const row = await this.prisma.serviceMetric.findUnique({
      where: {
        workspaceId_providerKey: { workspaceId, providerKey },
      },
    });
    return row ? mapRow(row) : null;
  }

  async listByWorkspace(workspaceId: string): Promise<ServiceMetricRecord[]> {
    const rows = await this.prisma.serviceMetric.findMany({
      where: { workspaceId },
      orderBy: { updatedAt: 'desc' },
    });
    return rows.map(mapRow);
  }
}

function mapRow(row: {
  id: string;
  workspaceId: string;
  providerKey: string;
  settledCount: number;
  failedCount: number;
  lastOutcomeAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}): ServiceMetricRecord {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    providerKey: row.providerKey,
    settledCount: row.settledCount,
    failedCount: row.failedCount,
    lastOutcomeAt: row.lastOutcomeAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
