import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { PaidServiceRecord, ProviderRecord } from '../domain/provider';
import {
  ProviderStatuses,
  ServiceStatuses,
  type ProviderStatus,
  type ServiceStatus,
} from '../domain/provider-status';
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

  clear(): void {
    this.providers.clear();
    this.services.clear();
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
      status: ServiceStatuses.ACTIVE,
      createdAt: now,
      updatedAt: now,
    };
    this.services.set(row.id, row);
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
      if (
        row.workspaceId === workspaceId &&
        row.externalKey === externalKey
      ) {
        return row;
      }
    }
    return null;
  }

  async setServiceStatus(
    workspaceId: string,
    serviceId: string,
    status: ServiceStatus,
  ): Promise<PaidServiceRecord | null> {
    const row = await this.findServiceById(workspaceId, serviceId);
    if (!row) {
      return null;
    }
    row.status = status;
    row.updatedAt = new Date();
    return row;
  }

  async updateServiceDetails(
    workspaceId: string,
    serviceId: string,
    patch: UpdateServiceDetailsInput,
  ): Promise<PaidServiceRecord | null> {
    const row = await this.findServiceById(workspaceId, serviceId);
    if (!row) {
      return null;
    }
    if (patch.name !== undefined) {
      row.name = patch.name;
    }
    if (patch.category !== undefined) {
      row.category = patch.category;
    }
    row.updatedAt = new Date();
    return row;
  }
}
