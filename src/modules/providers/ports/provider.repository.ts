import type { PaidServiceRecord, ProviderRecord } from '../domain/provider';
import type {
  ServiceAuditEventRecord,
  ServiceDetailsPatch,
} from '../domain/service-audit';
import type { ProviderStatus, ServiceStatus } from '../domain/provider-status';

export const PROVIDER_REPOSITORY = Symbol('PROVIDER_REPOSITORY');

export type CreateProviderInput = {
  workspaceId: string;
  name: string;
  verified?: boolean;
};

export type CreatePaidServiceInput = {
  workspaceId: string;
  providerId: string;
  externalKey: string;
  name: string;
  payTo: string;
  network: string;
  category?: string | null;
  endpointUrl?: string | null;
  maxPriceBaseUnits?: string | null;
  actorSubject: string;
};

export type UpdateServiceDetailsInput = ServiceDetailsPatch;

export type ProviderRepository = {
  createProvider(input: CreateProviderInput): Promise<ProviderRecord>;
  listProviders(workspaceId: string): Promise<ProviderRecord[]>;
  findProviderById(
    workspaceId: string,
    providerId: string,
  ): Promise<ProviderRecord | null>;
  setProviderStatus(
    workspaceId: string,
    providerId: string,
    status: ProviderStatus,
  ): Promise<ProviderRecord | null>;

  createService(input: CreatePaidServiceInput): Promise<PaidServiceRecord>;
  listServices(workspaceId: string): Promise<PaidServiceRecord[]>;
  findServiceById(
    workspaceId: string,
    serviceId: string,
  ): Promise<PaidServiceRecord | null>;
  findServiceByExternalKey(
    workspaceId: string,
    externalKey: string,
  ): Promise<PaidServiceRecord | null>;
  setServiceStatus(
    workspaceId: string,
    serviceId: string,
    status: ServiceStatus,
    actorSubject: string,
  ): Promise<PaidServiceRecord | null>;
  updateServiceDetails(
    workspaceId: string,
    serviceId: string,
    patch: UpdateServiceDetailsInput,
    actorSubject: string,
  ): Promise<PaidServiceRecord | null>;
  /** Newest first, at most 100. `null` when the service is not in the workspace. */
  listServiceEvents(
    workspaceId: string,
    serviceId: string,
  ): Promise<ServiceAuditEventRecord[] | null>;
};
