import { ethers } from 'ethers';
import { ChainConfigError } from '../chain.errors';

export {
  toAgentBytes32,
  toPaymentBytes32,
  toProviderBytes32,
} from '../chain-ids';

/** Workspace scope key used by AegoraRegistry V2 (`bytes32 workspaceId`). */
export function toWorkspaceBytes32(workspaceId: string): string {
  return ethers.id(workspaceId);
}

/** Evidence batch key used by AegoraEvidenceRegistry V2 (`bytes32 batchId`). */
export function toBatchBytes32(batchId: string): string {
  return ethers.id(batchId);
}

/**
 * Accepts a 32-byte hash with or without `0x` (receipt hashes are stored without
 * the prefix) and returns the canonical lowercase `0x`-prefixed form.
 */
export function normalizeBytes32Hash(value: string, field: string): string {
  const body = value.trim().replace(/^0x/i, '');
  if (!/^[0-9a-fA-F]{64}$/.test(body)) {
    throw new ChainConfigError(`${field} must be exactly 32 bytes`);
  }
  return `0x${body.toLowerCase()}`;
}
