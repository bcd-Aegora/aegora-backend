import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import type { PaidServiceRecord, ProviderRecord } from '../domain/provider';
import {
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
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.paidService.create({
        data: {
          workspaceId: input.workspaceId,
          providerId: input.providerId,
          externalKey: input.externalKey,
          name: input.name,
          payTo: input.payTo.toLowerCase(),
          network: input.network,
          category: input.category ?? null,
          endpointUrl: input.endpointUrl ?? null,
          maxPriceBaseUnits: input.maxPriceBaseUnits ?? null,
        },
      });
      await tx.serviceAuditEvent.create({
        data: {
          workspaceId: created.workspaceId,
          serviceId: created.id,
          action: ServiceAuditActions.REGISTERED,
          actorSubject: input.actorSubject,
          changes: { name: created.name, category: created.category },
        },
      });
      return created;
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
    actorSubject: string,
  ): Promise<PaidServiceRecord | null> {
    const row = await this.prisma.$transaction(async (tx) => {
      const existing = await lockService(tx, workspaceId, serviceId);
      if (!existing) {
        return null;
      }
      if (existing.status === status) {
        return existing;
      }
      const updated = await tx.paidService.update({
        where: { id: serviceId },
        data: { status },
      });
      await tx.serviceAuditEvent.create({
        data: {
          workspaceId,
          serviceId,
          action:
            status === ServiceStatuses.PAUSED
              ? ServiceAuditActions.PAUSED
              : ServiceAuditActions.RESUMED,
          actorSubject,
          // Stamped after the row lock, so history order matches write order.
          createdAt: new Date(),
        },
      });
      return updated;
    });
    return row ? toService(row) : null;
  }

  async updateServiceDetails(
    workspaceId: string,
    serviceId: string,
    patch: UpdateServiceDetailsInput,
    actorSubject: string,
  ): Promise<PaidServiceRecord | null> {
    const row = await this.prisma.$transaction(async (tx) => {
      const existing = await lockService(tx, workspaceId, serviceId);
      if (!existing) {
        return null;
      }
      const changes = diffServiceDetails(existing, patch);
      if (!changes) {
        return existing;
      }
      const updated = await tx.paidService.update({
        where: { id: serviceId },
        data: {
          ...(changes.name ? { name: changes.name.to } : {}),
          ...(changes.category ? { category: changes.category.to } : {}),
        },
      });
      await tx.serviceAuditEvent.create({
        data: {
          workspaceId,
          serviceId,
          action: ServiceAuditActions.UPDATED,
          actorSubject,
          changes,
          createdAt: new Date(),
        },
      });
      return updated;
    });
    return row ? toService(row) : null;
  }

  async listServiceEvents(
    workspaceId: string,
    serviceId: string,
  ): Promise<ServiceAuditEventRecord[] | null> {
    const service = await this.findServiceById(workspaceId, serviceId);
    if (!service) {
      return null;
    }
    const rows = await this.prisma.serviceAuditEvent.findMany({
      where: { workspaceId, serviceId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 100,
    });
    return rows.map((row) => ({
      id: row.id,
      workspaceId: row.workspaceId,
      serviceId: row.serviceId,
      action: row.action as ServiceAuditAction,
      actorSubject: row.actorSubject,
      changes: (row.changes as ServiceAuditChanges | null) ?? null,
      createdAt: row.createdAt,
    }));
  }
}

/**
 * Reads a service and holds its row lock until the transaction ends. Concurrent
 * changes to one service queue here, so each one sees the previous result and
 * records a correct history event, or none when nothing is left to change.
 */
async function lockService(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  serviceId: string,
) {
  await tx.$queryRaw`SELECT id FROM paid_services WHERE id = ${serviceId} AND workspace_id = ${workspaceId} FOR UPDATE`;
  return tx.paidService.findFirst({
    where: { id: serviceId, workspaceId },
  });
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
  endpointUrl: string | null;
  maxPriceBaseUnits: string | null;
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
    endpointUrl: row.endpointUrl,
    maxPriceBaseUnits: row.maxPriceBaseUnits,
    status: row.status as ServiceStatus,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
