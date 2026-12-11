import { ChainRevertError } from '../../../infrastructure/blockchain/chain.errors';

/**
 * What to do with a chain error from a Registry write:
 * - `final`: the chain will refuse this write every time; retrying is pointless;
 * - `superseded`: the chain already holds something newer; nothing left to do;
 * - `retry`: it may succeed later (ordering, pause, RPC or network trouble).
 */
export type ChainErrorKind = 'final' | 'superseded' | 'retry';

/** Registry reverts that no retry can fix. Names match the contract errors. */
const FINAL_REVERTS = new Set([
  'AgentRevokedTerminal',
  'InvalidStatusTransition',
  'InvalidPolicyExpiry',
  'PolicyIsRevoked',
  'ZeroPolicyHash',
  'ZeroId',
  'ZeroAddress',
  'AssetNotAllowed',
  'AutonomousAboveHardLimit',
  'AgentAlreadyRegistered',
  'ProviderAlreadyRegistered',
  'InvalidApprovalThreshold',
  // The signing key lacks the role: an operator must fix the key first.
  'AccessControlUnauthorizedAccount',
]);

/** Conflicts the adapters detect by reading the chain before sending. */
const FINAL_ADAPTER_REASONS = [
  'agent exists with a different identity',
  'provider exists with different terms',
];

export function classifyChainError(error: unknown): ChainErrorKind {
  if (!(error instanceof ChainRevertError)) return 'retry';
  const name = error.reason.split('(')[0].trim();
  if (name === 'PolicyVersionNotIncreasing') return 'superseded';
  if (FINAL_REVERTS.has(name)) return 'final';
  if (FINAL_ADAPTER_REASONS.some((reason) => error.reason.includes(reason))) {
    return 'final';
  }
  return 'retry';
}
