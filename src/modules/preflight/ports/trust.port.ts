import type { ProviderTrustSnapshot } from '../../policies/domain/evaluate-policy';

export const TRUST_PORT = Symbol('TRUST_PORT');

export type ProviderTrustLookup = {
  workspaceId: string;
  providerId: string;
};

export type TrustPort = {
  getProviderTrust(lookup: ProviderTrustLookup): Promise<ProviderTrustSnapshot>;
};
