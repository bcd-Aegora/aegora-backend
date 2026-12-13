import type { ProviderStatus, ServiceStatus } from './provider-status';

export type ProviderRecord = {
  id: string;
  workspaceId: string;
  name: string;
  status: ProviderStatus;
  verified: boolean;
  createdAt: Date;
  updatedAt: Date;
};

export type PaidServiceRecord = {
  id: string;
  workspaceId: string;
  providerId: string;
  externalKey: string;
  name: string;
  payTo: string;
  network: string;
  category: string | null;
  /** x402 endpoint; null for services paid directly. */
  endpointUrl: string | null;
  maxPriceBaseUnits: string | null;
  status: ServiceStatus;
  createdAt: Date;
  updatedAt: Date;
};
