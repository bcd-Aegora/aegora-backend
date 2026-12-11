import { AgentStatuses } from '../../agents/domain/agent-status';
import { Decisions, type Decision } from '../../policies/domain/decision';
import type { GovernanceState } from '../ports/governance-state.port';

/** How long an ALLOW decision can still be paid. */
export const ALLOW_SETTLEMENT_TTL_MS = 15 * 60 * 1000;
/** How long an approval can still be paid, counted from when it was given. */
export const APPROVAL_SETTLEMENT_TTL_MS = 60 * 60 * 1000;

export type SettlementGuardInput = {
  decision: Decision;
  evaluatedAt: Date;
  /** Set for approved REVIEW decisions. */
  approvalDecidedAt: Date | null;
  /** Set for approved REVIEW decisions: the approval's own expiry. */
  approvalExpiresAt: Date | null;
  policyVersion: number;
  policyHash: string;
  state: GovernanceState;
  now: Date;
};

export type SettlementDenial = {
  kind: 'GOVERNANCE_CHANGED' | 'DECISION_STALE';
  message: string;
};

/**
 * Preflight is a snapshot. Before money moves, check that the agent, incident,
 * provider and policy state still permit it and that the decision is recent.
 * Pure: no I/O.
 */
export function checkSettlementGuard(
  input: SettlementGuardInput,
): SettlementDenial | null {
  const { state, now } = input;

  if (state.agentStatus !== AgentStatuses.ACTIVE) {
    return changed(`Agent is ${state.agentStatus} and cannot pay`);
  }
  if (state.incidentActive) {
    return changed('An active incident is blocking payments for this agent');
  }

  // Preflight blocks unverified providers, so this one has changed since.
  if (!state.providerVerified) {
    return changed('Provider is no longer verified');
  }

  const policy = state.activePolicy;
  if (!policy) {
    return changed('Agent has no active policy');
  }
  if (
    policy.version !== input.policyVersion ||
    policy.policyHash !== input.policyHash
  ) {
    return changed(
      `Policy changed from version ${input.policyVersion} to ${policy.version}: run preflight again`,
    );
  }
  if (
    (policy.activeFrom && now < policy.activeFrom) ||
    (policy.expiresAt && now > policy.expiresAt)
  ) {
    return changed('Policy is outside its active window');
  }

  const approved = input.decision === Decisions.REVIEW;
  const decidedAt = approved ? input.approvalDecidedAt : input.evaluatedAt;
  const ttl = approved ? APPROVAL_SETTLEMENT_TTL_MS : ALLOW_SETTLEMENT_TTL_MS;
  if (!decidedAt || now.getTime() - decidedAt.getTime() >= ttl) {
    return {
      kind: 'DECISION_STALE',
      message: `${approved ? 'Approval' : 'Decision'} is too old to pay: run preflight again`,
    };
  }

  if (
    approved &&
    (!input.approvalExpiresAt ||
      now.getTime() >= input.approvalExpiresAt.getTime())
  ) {
    return {
      kind: 'DECISION_STALE',
      message: 'Approval has expired: run preflight again',
    };
  }

  return null;
}

/** A null snapshot means preflight saw no catalog recipient to compare with. */
export function recipientChanged(
  payToSnapshot: string | null,
  payTo: string,
): boolean {
  return (
    payToSnapshot !== null &&
    payToSnapshot.trim().toLowerCase() !== payTo.trim().toLowerCase()
  );
}

function changed(message: string): SettlementDenial {
  return { kind: 'GOVERNANCE_CHANGED', message };
}
