import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { PaidServiceRecord, ProviderRecord } from '../domain/provider';
import {
  ProviderStatuses,
  ServiceStatuses,
  type ProviderStatus,
  type ServiceStatus,
} from '../domain/provider-status';
import {
  ServiceAuditActions,
  diffServiceDetails,
  type ServiceAuditAction,
  type ServiceAuditChanges,
  type ServiceAuditEventRecord,
} from '../domain/service-audit';
import type {
  CreatePaidServiceInput,
  CreateProviderInput,
  ProviderRepository,
  UpdateServiceDetailsInput,
} from '../ports/provider.repository';

@Injectable()
export class InMemoryProviderRepository implements ProviderRepository {
  private readonly providers = new Map<string, ProviderRecord>();
  private readonly services = new Map<string, PaidServiceRecord>();

  private readonly events: ServiceAuditEventRecord[] = [];

  clear(): void {
    this.providers.clear();
    this.services.clear();
    this.events.length = 0;
  }

  private record(
    row: PaidServiceRecord,
    action: ServiceAuditAction,
    actorSubject: string,
    changes: ServiceAuditChanges | null,
  ): void {
    this.events.push({
      id: randomUUID(),
      workspaceId: row.workspaceId,
      serviceId: row.id,
      action,
      actorSubject,
      changes,
      createdAt: new Date(),
    });
  }

  async createProvider(input: CreateProviderInput): Promise<ProviderRecord> {
    const now = new Date();
    const row: ProviderRecord = {
      id: randomUUID(),
      workspaceId: input.workspaceId,
      name: input.name,
      status: ProviderStatuses.ACTIVE,
      verified: input.verified ?? false,
      createdAt: now,
      updatedAt: now,
    };
    this.providers.set(row.id, row);
    return row;
  }

  async listProviders(workspaceId: string): Promise<ProviderRecord[]> {
    return [...this.providers.values()].filter(
      (p) => p.workspaceId === workspaceId,
    );
  }

  async findProviderById(
    workspaceId: string,
    providerId: string,
  ): Promise<ProviderRecord | null> {
    const row = this.providers.get(providerId);
    if (!row || row.workspaceId !== workspaceId) {
      return null;
    }
    return row;
  }

  async setProviderStatus(
    workspaceId: string,
    providerId: string,
    status: ProviderStatus,
  ): Promise<ProviderRecord | null> {
    const row = await this.findProviderById(workspaceId, providerId);
    if (!row) {
      return null;
    }
    row.status = status;
    row.updatedAt = new Date();
    return row;
  }

  async createService(
    input: CreatePaidServiceInput,
  ): Promise<PaidServiceRecord> {
    const now = new Date();
    const row: PaidServiceRecord = {
      id: randomUUID(),
      workspaceId: input.workspaceId,
      providerId: input.providerId,
      externalKey: input.externalKey,
      name: input.name,
      payTo: input.payTo.toLowerCase(),
      network: input.network,
      category: input.category ?? null,
      endpointUrl: input.endpointUrl ?? null,
      maxPriceBaseUnits: input.maxPriceBaseUnits ?? null,
      status: ServiceStatuses.ACTIVE,
      createdAt: now,
      updatedAt: now,
    };
    this.services.set(row.id, row);
    this.record(row, ServiceAuditActions.REGISTERED, input.actorSubject, {
      name: row.name,
      category: row.category,
    });
    return row;
  }

  async listServices(workspaceId: string): Promise<PaidServiceRecord[]> {
    return [...this.services.values()].filter(
      (s) => s.workspaceId === workspaceId,
    );
  }

  async findServiceById(
    workspaceId: string,
    serviceId: string,
  ): Promise<PaidServiceRecord | null> {
    const row = this.services.get(serviceId);
    if (!row || row.workspaceId !== workspaceId) {
      return null;
    }
    return row;
  }

  async findServiceByExternalKey(
    workspaceId: string,
    externalKey: string,
  ): Promise<PaidServiceRecord | null> {
    for (const row of this.services.values()) {
      if (row.workspaceId === workspaceId && row.externalKey === externalKey) {
        return row;
      }
    }
    return null;
  }

  async setServiceStatus(
    workspaceId: string,
    serviceId: string,
    status: ServiceStatus,
    actorSubject: string,
  ): Promise<PaidServiceRecord | null> {
    const row = await this.findServiceById(workspaceId, serviceId);
    if (!row) {
      return null;
    }
    if (row.status === status) {
      return row;
    }
    row.status = status;
    row.updatedAt = new Date();
    this.record(
      row,
      status === ServiceStatuses.PAUSED
        ? ServiceAuditActions.PAUSED
        : ServiceAuditActions.RESUMED,
      actorSubject,
      null,
    );
    return row;
  }

  async updateServiceDetails(
    workspaceId: string,
    serviceId: string,
    patch: UpdateServiceDetailsInput,
    actorSubject: string,
  ): Promise<PaidServiceRecord | null> {
    const row = await this.findServiceById(workspaceId, serviceId);
    if (!row) {
      return null;
    }
    const changes = diffServiceDetails(row, patch);
    if (!changes) {
      return row;
    }
    if (changes.name) {
      row.name = changes.name.to;
    }
    if (changes.category) {
      row.category = changes.category.to;
    }
    row.updatedAt = new Date();
    this.record(row, ServiceAuditActions.UPDATED, actorSubject, changes);
    return row;
  }

  async listServiceEvents(
    workspaceId: string,
    serviceId: string,
  ): Promise<ServiceAuditEventRecord[] | null> {
    const row = await this.findServiceById(workspaceId, serviceId);
    if (!row) {
      return null;
    }
    return this.events
      .filter((e) => e.workspaceId === workspaceId && e.serviceId === serviceId)
      .reverse()
      .slice(0, 100);
  }
}
