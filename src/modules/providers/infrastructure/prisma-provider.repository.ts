import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import type { PaidServiceRecord, ProviderRecord } from '../domain/provider';
import type { ProviderStatus, ServiceStatus } from '../domain/provider-status';
import type {
  CreatePaidServiceInput,
  CreateProviderInput,
  ProviderRepository,
  UpdateServiceDetailsInput,
} from '../ports/provider.repository';

@Injectable()
export class PrismaProviderRepository implements ProviderRepository {
  constructor(private readonly prisma: PrismaService) {}

  async createProvider(input: CreateProviderInput): Promise<ProviderRecord> {
    const row = await this.prisma.provider.create({
      data: {
        workspaceId: input.workspaceId,
        name: input.name,
        verified: input.verified ?? false,
      },
    });
    return toProvider(row);
  }

  async listProviders(workspaceId: string): Promise<ProviderRecord[]> {
    const rows = await this.prisma.provider.findMany({
      where: { workspaceId },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map(toProvider);
  }

  async findProviderById(
    workspaceId: string,
    providerId: string,
  ): Promise<ProviderRecord | null> {
    const row = await this.prisma.provider.findFirst({
      where: { id: providerId, workspaceId },
    });
    return row ? toProvider(row) : null;
  }

  async setProviderStatus(
    workspaceId: string,
    providerId: string,
    status: ProviderStatus,
  ): Promise<ProviderRecord | null> {
    const existing = await this.findProviderById(workspaceId, providerId);
    if (!existing) {
      return null;
    }
    const row = await this.prisma.provider.update({
      where: { id: providerId },
      data: { status },
    });
    return toProvider(row);
  }

  async createService(
    input: CreatePaidServiceInput,
  ): Promise<PaidServiceRecord> {
    const row = await this.prisma.paidService.create({
      data: {
        workspaceId: input.workspaceId,
        providerId: input.providerId,
        externalKey: input.externalKey,
        name: input.name,
        payTo: input.payTo.toLowerCase(),
        network: input.network,
        category: input.category ?? null,
      },
    });
    return toService(row);
  }

  async listServices(workspaceId: string): Promise<PaidServiceRecord[]> {
    const rows = await this.prisma.paidService.findMany({
      where: { workspaceId },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map(toService);
  }

  async findServiceById(
    workspaceId: string,
    serviceId: string,
  ): Promise<PaidServiceRecord | null> {
    const row = await this.prisma.paidService.findFirst({
      where: { id: serviceId, workspaceId },
    });
    return row ? toService(row) : null;
  }

  async findServiceByExternalKey(
    workspaceId: string,
    externalKey: string,
  ): Promise<PaidServiceRecord | null> {
    const row = await this.prisma.paidService.findUnique({
      where: {
        workspaceId_externalKey: { workspaceId, externalKey },
      },
    });
    return row ? toService(row) : null;
  }

  async setServiceStatus(
    workspaceId: string,
    serviceId: string,
    status: ServiceStatus,
  ): Promise<PaidServiceRecord | null> {
    const existing = await this.findServiceById(workspaceId, serviceId);
    if (!existing) {
      return null;
    }
    const row = await this.prisma.paidService.update({
      where: { id: serviceId },
      data: { status },
    });
    return toService(row);
  }

  async updateServiceDetails(
    workspaceId: string,
    serviceId: string,
    patch: UpdateServiceDetailsInput,
  ): Promise<PaidServiceRecord | null> {
    const existing = await this.findServiceById(workspaceId, serviceId);
    if (!existing) {
      return null;
    }
    const row = await this.prisma.paidService.update({
      where: { id: serviceId },
      data: {
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(patch.category !== undefined ? { category: patch.category } : {}),
      },
    });
    return toService(row);
  }
}

function toProvider(row: {
  id: string;
  workspaceId: string;
  name: string;
  status: string;
  verified: boolean;
  createdAt: Date;
  updatedAt: Date;
}): ProviderRecord {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    name: row.name,
    status: row.status as ProviderStatus,
    verified: row.verified,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toService(row: {
  id: string;
  workspaceId: string;
  providerId: string;
  externalKey: string;
  name: string;
  payTo: string;
  network: string;
  category: string | null;
  status: string;
  createdAt: Date;
  updatedAt: Date;
}): PaidServiceRecord {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    providerId: row.providerId,
    externalKey: row.externalKey,
    name: row.name,
    payTo: row.payTo,
    network: row.network,
    category: row.category,
    status: row.status as ServiceStatus,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
