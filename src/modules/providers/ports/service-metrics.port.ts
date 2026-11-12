import type {
  ServiceMetricRecord,
  SettlementOutcome,
} from '../domain/service-metric';

export const SERVICE_METRICS_PORT = Symbol('SERVICE_METRICS_PORT');

export type ServiceMetricsPort = {
  recordOutcome(input: {
    workspaceId: string;
    providerKey: string;
    outcome: SettlementOutcome;
    at?: Date;
  }): Promise<ServiceMetricRecord>;
  findByProviderKey(
    workspaceId: string,
    providerKey: string,
  ): Promise<ServiceMetricRecord | null>;
  listByWorkspace(workspaceId: string): Promise<ServiceMetricRecord[]>;
};
