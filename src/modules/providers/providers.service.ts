import { Inject, Injectable } from '@nestjs/common';
import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';
import { parseOutboundUrl } from '../../infrastructure/http/guarded-get';
import {
  CHAIN_SYNC_PORT,
  type ChainSyncPort,
} from '../chain-sync/ports/chain-sync.port';
import type { WorkspaceAccess } from '../identity/ports/workspace-access.port';
import { WORKSPACE_ACCESS } from '../identity/ports/workspace-access.port';
import { WorkspacePermissions } from '../identity/workspace-permissions';
import {
  providerTrustSnapshot,
  type ProviderTrustSnapshot,
} from '../policies/domain/evaluate-policy';
import type { PaidServiceRecord, ProviderRecord } from './domain/provider';
import { ProviderStatuses, ServiceStatuses } from './domain/provider-status';
import type { ServiceAuditEventRecord } from './domain/service-audit';
import type { ServiceMetricRecord } from './domain/service-metric';
import {
  PROVIDER_REPOSITORY,
  type ProviderRepository,
} from './ports/provider.repository';
import {
  SERVICE_METRICS_PORT,
  type ServiceMetricsPort,
} from './ports/service-metrics.port';

@Injectable()
export class ProvidersService {
  constructor(
    @Inject(PROVIDER_REPOSITORY)
    private readonly providers: ProviderRepository,
    @Inject(WORKSPACE_ACCESS) private readonly workspaceAccess: WorkspaceAccess,
    @Inject(SERVICE_METRICS_PORT)
    private readonly metrics: ServiceMetricsPort,
    @Inject(CHAIN_SYNC_PORT) private readonly chainSync: ChainSyncPort,
  ) {}

  async createProvider(command: {
    workspaceId: string;
    userSubject: string;
    name: string;
    verified?: boolean;
  }): Promise<ProviderRecord> {
    await this.workspaceAccess.assertCan(
      command.userSubject,
      command.workspaceId,
      WorkspacePermissions.PROVIDERS_WRITE,
    );
    return this.providers.createProvider({
      workspaceId: command.workspaceId,
      name: command.name,
      verified: command.verified,
    });
  }

  async listProviders(
    workspaceId: string,
    userSubject: string,
  ): Promise<ProviderRecord[]> {
    await this.workspaceAccess.assertCan(
      userSubject,
      workspaceId,
      WorkspacePermissions.PROVIDERS_READ,
    );
    return this.providers.listProviders(workspaceId);
  }

  async createService(command: {
    workspaceId: string;
    userSubject: string;
    providerId: string;
    externalKey: string;
    name: string;
    payTo: string;
    network: string;
    category?: string | null;
    endpointUrl?: string;
    maxPriceBaseUnits?: string;
  }): Promise<PaidServiceRecord> {
    await this.workspaceAccess.assertCan(
      command.userSubject,
      command.workspaceId,
      WorkspacePermissions.PROVIDERS_WRITE,
    );
    if (
      command.endpointUrl !== undefined ||
      command.maxPriceBaseUnits !== undefined
    ) {
      await this.workspaceAccess.assertCan(
        command.userSubject,
        command.workspaceId,
        WorkspacePermissions.PROVIDERS_WRITE_URL_SERVICE,
      );
      assertUrlService(command);
    }

    const provider = await this.providers.findProviderById(
      command.workspaceId,
      command.providerId,
    );
    if (!provider) {
      throw new AppError(
        ErrorCodes.PROVIDER_NOT_FOUND,
        'Provider not found',
        404,
      );
    }
    if (provider.status === ProviderStatuses.REVOKED) {
      throw new AppError(
        ErrorCodes.PROVIDER_INVALID_STATUS,
        'Cannot add services to a revoked provider',
        409,
      );
    }

    const existing = await this.providers.findServiceByExternalKey(
      command.workspaceId,
      command.externalKey,
    );
    if (existing) {
      throw new AppError(
        ErrorCodes.SERVICE_KEY_CONFLICT,
        `Service externalKey "${command.externalKey}" already exists`,
        409,
      );
    }

    const created = await this.providers.createService({
      workspaceId: command.workspaceId,
      providerId: command.providerId,
      externalKey: command.externalKey,
      name: command.name,
      payTo: command.payTo,
      network: command.network,
      category: command.category,
      endpointUrl: command.endpointUrl,
      maxPriceBaseUnits: command.maxPriceBaseUnits,
      actorSubject: command.userSubject,
    });

    await this.chainSync.enqueueRegisterProvider({
      workspaceId: created.workspaceId,
      providerKey: created.externalKey,
      serviceId: created.id,
    });
    return created;
  }

  async listServices(
    workspaceId: string,
    userSubject: string,
  ): Promise<
    Array<{ service: PaidServiceRecord; metrics: ServiceMetricRecord | null }>
  > {
    await this.workspaceAccess.assertCan(
      userSubject,
      workspaceId,
      WorkspacePermissions.PROVIDERS_READ,
    );
    const [services, metrics] = await Promise.all([
      this.providers.listServices(workspaceId),
      this.metrics.listByWorkspace(workspaceId),
    ]);
    const byKey = new Map(metrics.map((row) => [row.providerKey, row]));
    return services.map((service) => ({
      service,
      metrics: byKey.get(service.externalKey) ?? null,
    }));
  }

  async pauseService(command: {
    workspaceId: string;
    userSubject: string;
    serviceId: string;
  }): Promise<PaidServiceRecord> {
    return this.setServiceStatus(command, ServiceStatuses.PAUSED);
  }

  async resumeService(command: {
    workspaceId: string;
    userSubject: string;
    serviceId: string;
  }): Promise<PaidServiceRecord> {
    return this.setServiceStatus(command, ServiceStatuses.ACTIVE);
  }

  async updateService(command: {
    workspaceId: string;
    userSubject: string;
    serviceId: string;
    name?: string;
    category?: string | null;
  }): Promise<PaidServiceRecord> {
    await this.workspaceAccess.assertCan(
      command.userSubject,
      command.workspaceId,
      WorkspacePermissions.PROVIDERS_WRITE,
    );
    if (command.name === undefined && command.category === undefined) {
      throw new AppError(
        ErrorCodes.VALIDATION_ERROR,
        'Provide a name or a category to update',
        400,
      );
    }
    const updated = await this.providers.updateServiceDetails(
      command.workspaceId,
      command.serviceId,
      { name: command.name, category: command.category },
      command.userSubject,
    );
    if (!updated) {
      throw new AppError(
        ErrorCodes.SERVICE_NOT_FOUND,
        'Service not found',
        404,
      );
    }
    return updated;
  }

  async getServiceHistory(command: {
    workspaceId: string;
    userSubject: string;
    serviceId: string;
  }): Promise<ServiceAuditEventRecord[]> {
    await this.workspaceAccess.assertCan(
      command.userSubject,
      command.workspaceId,
      WorkspacePermissions.PROVIDERS_READ,
    );
    const events = await this.providers.listServiceEvents(
      command.workspaceId,
      command.serviceId,
    );
    if (!events) {
      throw new AppError(
        ErrorCodes.SERVICE_NOT_FOUND,
        'Service not found',
        404,
      );
    }
    return events;
  }

  private async setServiceStatus(
    command: {
      workspaceId: string;
      userSubject: string;
      serviceId: string;
    },
    status: (typeof ServiceStatuses)[keyof typeof ServiceStatuses],
  ): Promise<PaidServiceRecord> {
    await this.workspaceAccess.assertCan(
      command.userSubject,
      command.workspaceId,
      WorkspacePermissions.PROVIDERS_WRITE,
    );
    // Resuming a URL service makes it payable again; pausing only stops it.
    if (status === ServiceStatuses.ACTIVE) {
      const current = await this.providers.findServiceById(
        command.workspaceId,
        command.serviceId,
      );
      if (current?.endpointUrl) {
        await this.workspaceAccess.assertCan(
          command.userSubject,
          command.workspaceId,
          WorkspacePermissions.PROVIDERS_WRITE_URL_SERVICE,
        );
      }
    }
    const updated = await this.providers.setServiceStatus(
      command.workspaceId,
      command.serviceId,
      status,
      command.userSubject,
    );
    if (!updated) {
      throw new AppError(
        ErrorCodes.SERVICE_NOT_FOUND,
        'Service not found',
        404,
      );
    }

    await this.chainSync.enqueueSetProviderStatus({
      workspaceId: updated.workspaceId,
      providerKey: updated.externalKey,
      serviceId: updated.id,
    });
    return updated;
  }

  /** Internal settle lookup — no RBAC (caller already authorized payments:execute). */
  async resolveActivePayTo(
    workspaceId: string,
    providerOrServiceKey: string,
  ): Promise<string | null> {
    const service = await this.findServiceByKey(
      workspaceId,
      providerOrServiceKey,
    );
    if (!service || service.status !== ServiceStatuses.ACTIVE) {
      return null;
    }
    const provider = await this.providers.findProviderById(
      workspaceId,
      service.providerId,
    );
    if (!provider || provider.status !== ProviderStatuses.ACTIVE) {
      return null;
    }
    return service.payTo;
  }

  /**
   * Internal lookup of a service Aegora pays through its URL, in any status.
   * Null for every other key. No RBAC: callers authorize first.
   */
  async findUrlService(
    workspaceId: string,
    key: string,
  ): Promise<{ service: PaidServiceRecord; providerActive: boolean } | null> {
    const service = await this.findServiceByKey(workspaceId, key.trim());
    if (!service?.endpointUrl) {
      return null;
    }
    const provider = await this.providers.findProviderById(
      workspaceId,
      service.providerId,
    );
    return {
      service,
      providerActive: provider?.status === ProviderStatuses.ACTIVE,
    };
  }

  /**
   * Internal preflight trust lookup — fail closed.
   * Resolves service externalKey / service id, else provider id.
   * Returns an evidence profile (successes, failures, ownership, admin verification).
   */
  async resolveProviderTrust(
    workspaceId: string,
    providerOrServiceKey: string,
  ): Promise<ProviderTrustSnapshot> {
    const metrics = await this.metrics.findByProviderKey(
      workspaceId,
      providerOrServiceKey,
    );
    const settledCount = metrics?.settledCount ?? 0;
    const failedCount = metrics?.failedCount ?? 0;

    const service = await this.findServiceByKey(
      workspaceId,
      providerOrServiceKey,
    );
    if (service) {
      if (service.status !== ServiceStatuses.ACTIVE) {
        return providerTrustSnapshot({ settledCount, failedCount });
      }
      const provider = await this.providers.findProviderById(
        workspaceId,
        service.providerId,
      );
      const adminVerified = !!provider?.verified;
      const providerActive = provider?.status === ProviderStatuses.ACTIVE;
      const ownershipBound = isNonEmptyPayTo(service.payTo);
      return providerTrustSnapshot({
        verified: providerActive && adminVerified,
        adminVerified,
        settledCount,
        failedCount,
        ownershipBound,
      });
    }

    const provider = await this.providers.findProviderById(
      workspaceId,
      providerOrServiceKey,
    );
    if (!provider) {
      return providerTrustSnapshot({ settledCount, failedCount });
    }
    const adminVerified = provider.verified;
    return providerTrustSnapshot({
      verified: provider.status === ProviderStatuses.ACTIVE && adminVerified,
      adminVerified,
      settledCount,
      failedCount,
      ownershipBound: false,
    });
  }

  private async findServiceByKey(
    workspaceId: string,
    providerOrServiceKey: string,
  ) {
    const byKey = await this.providers.findServiceByExternalKey(
      workspaceId,
      providerOrServiceKey,
    );
    return (
      byKey ??
      (await this.providers.findServiceById(workspaceId, providerOrServiceKey))
    );
  }
}

function isNonEmptyPayTo(payTo: string | null | undefined): boolean {
  const trimmed = payTo?.trim() ?? '';
  if (!trimmed) {
    return false;
  }
  // Zero address is not a useful recipient binding.
  return !/^0x0{40}$/i.test(trimmed);
}

function assertUrlService(command: {
  endpointUrl?: string;
  maxPriceBaseUnits?: string;
  network: string;
}): void {
  const invalid = (message: string) =>
    new AppError(ErrorCodes.VALIDATION_ERROR, message, 400);
  const { endpointUrl, maxPriceBaseUnits, network } = command;
  if (!endpointUrl || !maxPriceBaseUnits) {
    throw invalid('Set both endpointUrl and maxPriceBaseUnits, or neither');
  }
  if (network !== 'eip155:84532') {
    throw invalid('A URL service must use network eip155:84532');
  }
  if (!/^[1-9]\d*$/.test(maxPriceBaseUnits)) {
    throw invalid('maxPriceBaseUnits must be a positive integer');
  }
  try {
    parseOutboundUrl(endpointUrl, process.env.NODE_ENV === 'production');
  } catch (error) {
    throw invalid(`endpointUrl: ${(error as Error).message}`);
  }
}
