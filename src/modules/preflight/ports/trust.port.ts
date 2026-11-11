import type { ProviderTrustSnapshot } from '../../policies/domain/evaluate-policy';

export const TRUST_PORT = Symbol('TRUST_PORT');

export type TrustPort = {
  getProviderTrust(providerId: string): Promise<ProviderTrustSnapshot>;
};
