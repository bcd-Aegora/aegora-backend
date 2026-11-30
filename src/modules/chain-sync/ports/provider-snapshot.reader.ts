export const PROVIDER_SNAPSHOT_READER = Symbol('PROVIDER_SNAPSHOT_READER');

export type ProviderSnapshot = {
  serviceId: string;
  workspaceId: string;
  /** Settlement / Registry provider key (= service externalKey). */
  providerKey: string;
  payTo: string;
  serviceStatus: 'ACTIVE' | 'PAUSED' | 'REVOKED';
  providerStatus: 'ACTIVE' | 'PAUSED' | 'REVOKED';
  providerVerified: boolean;
};

export type ProviderSnapshotReader = {
  getByServiceId(
    workspaceId: string,
    serviceId: string,
  ): Promise<ProviderSnapshot | null>;
};
