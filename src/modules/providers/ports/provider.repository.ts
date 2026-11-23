import type { PaidServiceRecord, ProviderRecord } from '../domain/provider';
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
};

export type UpdateServiceDetailsInput = {
  name?: string;
  /** `null` clears the category; `undefined` leaves it unchanged. */
  category?: string | null;
};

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
  ): Promise<PaidServiceRecord | null>;
  updateServiceDetails(
    workspaceId: string,
    serviceId: string,
    patch: UpdateServiceDetailsInput,
  ): Promise<PaidServiceRecord | null>;
};
