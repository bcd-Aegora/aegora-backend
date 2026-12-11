import { id as keccakId } from 'ethers';
import type { ManagedEntityStatus } from '../../../infrastructure/blockchain/chain.port';

/**
 * Fixed metadata hashes per entity type, shared by the V1 and V2 appliers.
 * Fixed values keep a re-registration identical, so writes stay idempotent.
 */
export const AGENT_METADATA_HASH = keccakId('aegora:agent-lifecycle');
export const PROVIDER_METADATA_HASH = keccakId('aegora:provider-lifecycle');

/** On chain, a provider is ACTIVE only when its service is active and the provider is active and verified. */
export function desiredProviderStatus(snapshot: {
  serviceStatus: string;
  providerStatus: string;
  providerVerified: boolean;
}): ManagedEntityStatus {
  if (
    snapshot.providerStatus === 'REVOKED' ||
    snapshot.serviceStatus === 'REVOKED'
  ) {
    return 'REVOKED';
  }
  if (
    snapshot.serviceStatus === 'ACTIVE' &&
    snapshot.providerStatus === 'ACTIVE' &&
    snapshot.providerVerified
  ) {
    return 'ACTIVE';
  }
  return 'PAUSED';
}
