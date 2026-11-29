import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { ServiceMetricRecord } from '../domain/service-metric';
import type { ServiceMetricsPort } from '../ports/service-metrics.port';

@Injectable()
export class InMemoryServiceMetricsAdapter implements ServiceMetricsPort {
  private readonly byKey = new Map<string, ServiceMetricRecord>();

  reset(): void {
    this.byKey.clear();
  }

  async recordOutcome(input: {
    workspaceId: string;
    providerKey: string;
    outcome: 'SETTLED' | 'FAILED';
    at?: Date;
  }): Promise<ServiceMetricRecord> {
    const key = `${input.workspaceId}:${input.providerKey}`;
    const now = input.at ?? new Date();
    const existing = this.byKey.get(key);
    if (!existing) {
      const created: ServiceMetricRecord = {
        id: randomUUID(),
        workspaceId: input.workspaceId,
        providerKey: input.providerKey,
        settledCount: input.outcome === 'SETTLED' ? 1 : 0,
        failedCount: input.outcome === 'FAILED' ? 1 : 0,
        lastOutcomeAt: now,
        createdAt: now,
        updatedAt: now,
      };
      this.byKey.set(key, created);
      return { ...created };
    }
    const next: ServiceMetricRecord = {
      ...existing,
      settledCount:
        existing.settledCount + (input.outcome === 'SETTLED' ? 1 : 0),
      failedCount: existing.failedCount + (input.outcome === 'FAILED' ? 1 : 0),
      lastOutcomeAt: now,
      updatedAt: now,
    };
    this.byKey.set(key, next);
    return { ...next };
  }

  async findByProviderKey(
    workspaceId: string,
    providerKey: string,
  ): Promise<ServiceMetricRecord | null> {
    const row = this.byKey.get(`${workspaceId}:${providerKey}`);
    return row ? { ...row } : null;
  }

  async listByWorkspace(workspaceId: string): Promise<ServiceMetricRecord[]> {
    return [...this.byKey.values()]
      .filter((row) => row.workspaceId === workspaceId)
      .map((row) => ({ ...row }));
  }
}
