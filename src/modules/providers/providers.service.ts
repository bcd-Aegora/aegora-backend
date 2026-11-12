import { Inject, Injectable } from '@nestjs/common';
import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';
import type { WorkspaceAccess } from '../identity/ports/workspace-access.port';
import { WORKSPACE_ACCESS } from '../identity/ports/workspace-access.port';
import { WorkspacePermissions } from '../identity/workspace-permissions';
import type { PaidServiceRecord, ProviderRecord } from './domain/provider';
import {
  ProviderStatuses,
  ServiceStatuses,
} from './domain/provider-status';
import {
  PROVIDER_REPOSITORY,
  type ProviderRepository,
} from './ports/provider.repository';

@Injectable()
export class ProvidersService {
  constructor(
    @Inject(PROVIDER_REPOSITORY)
    private readonly providers: ProviderRepository,
    @Inject(WORKSPACE_ACCESS) private readonly workspaceAccess: WorkspaceAccess,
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
  }): Promise<PaidServiceRecord> {
    await this.workspaceAccess.assertCan(
      command.userSubject,
      command.workspaceId,
      WorkspacePermissions.PROVIDERS_WRITE,
    );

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

    return this.providers.createService({
      workspaceId: command.workspaceId,
      providerId: command.providerId,
      externalKey: command.externalKey,
      name: command.name,
      payTo: command.payTo,
      network: command.network,
      category: command.category,
    });
  }

  async listServices(
    workspaceId: string,
    userSubject: string,
  ): Promise<PaidServiceRecord[]> {
    await this.workspaceAccess.assertCan(
      userSubject,
      workspaceId,
      WorkspacePermissions.PROVIDERS_READ,
    );
    return this.providers.listServices(workspaceId);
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
    const updated = await this.providers.setServiceStatus(
      command.workspaceId,
      command.serviceId,
      status,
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

  /** Internal settle lookup — no RBAC (caller already authorized payments:execute). */
  async resolveActivePayTo(
    workspaceId: string,
    providerOrServiceKey: string,
  ): Promise<string | null> {
    const byKey = await this.providers.findServiceByExternalKey(
      workspaceId,
      providerOrServiceKey,
    );
    const service =
      byKey ??
      (await this.providers.findServiceById(
        workspaceId,
        providerOrServiceKey,
      ));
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
}
