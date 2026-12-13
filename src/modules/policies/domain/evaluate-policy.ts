import type { AgentStatus } from '../../agents/domain/agent-status';
import { AgentStatuses } from '../../agents/domain/agent-status';
import { Decisions, type Decision } from './decision';
import type { PolicyRules } from './policy-rules';
import { ReasonCodes, type ReasonCode } from './reason-codes';

export type PolicyEvaluationRequest = {
  amountBaseUnits: string;
  asset: string;
  network: string;
  providerId: string;
  category: string | null;
};

/**
 * Provider trust evidence profile used at preflight.
 * Fail-closed gate is `verified`; other fields are audit/explainability evidence,
 * not absolute guarantees of future delivery.
 */
export type ProviderTrustSnapshot = {
  /** ACTIVE catalog provider with admin verification — policy fail-closed gate. */
  verified: boolean;
  /** Workspace admin marked this provider verified in the catalog. */
  adminVerified: boolean;
  /** Successful settlements recorded for this provider/service key. */
  settledCount: number;
  /** Failed settlements recorded for this provider/service key. */
  failedCount: number;
  /**
   * Catalog recipient binding present (non-empty payTo on an ACTIVE service).
   * Workspace registry binding only — not a cryptographic ownership proof.
   */
  ownershipBound: boolean;
};

/** Empty/fail-closed evidence profile. */
export function providerTrustSnapshot(
  overrides: Partial<ProviderTrustSnapshot> = {},
): ProviderTrustSnapshot {
  return {
    verified: false,
    adminVerified: false,
    settledCount: 0,
    failedCount: 0,
    ownershipBound: false,
    ...overrides,
  };
}

/** How many FAILED settlements in the lookback window trip REPEATED_FAILURES. */
export const REPEATED_FAILURE_THRESHOLD = 3;

export type RiskSnapshot = {
  isDuplicate: boolean;
  spentTodayBaseUnits: string;
  spentMonthBaseUnits: string;
  requestsInLastHour: number;
  /** FAILED settlements for this agent in the recent window (UTC hour). */
  recentFailedSettlements: number;
  /** Workspace or agent-scoped operational incident is active. */
  incidentActive: boolean;
  /**
   * Related prior request (same agent+provider, 24h) changed amount by ≥20%.
   * REVIEW when no BLOCK fires.
   */
  materialAmountChange: boolean;
  /** Related prior request changed catalog payTo. Fail-closed BLOCK. */
  materialRecipientChange: boolean;
};

export type PolicyEvaluationInput = {
  agentStatus: AgentStatus;
  policyVersion: number;
  policyHash: string;
  rules: PolicyRules;
  request: PolicyEvaluationRequest;
  trust: ProviderTrustSnapshot;
  risk: RiskSnapshot;
  /** Injected for deterministic tests. */
  now: Date;
};

export type PolicyEvaluationResult = {
  decision: Decision;
  reasonCodes: ReasonCode[];
  policyVersion: number;
  policyHash: string;
  evaluatedAt: string;
};

/**
 * Pure deterministic policy engine. No I/O, no Nest, no DB.
 * BLOCK reasons are collected exhaustively; REVIEW is only considered when no BLOCK fires.
 */
export function evaluatePolicy(
  input: PolicyEvaluationInput,
): PolicyEvaluationResult {
  const blockReasons: ReasonCode[] = [];
  const reviewReasons: ReasonCode[] = [];
  const amount = parseBaseUnits(
    input.request.amountBaseUnits,
    'amountBaseUnits',
  );

  if (
    input.agentStatus === AgentStatuses.PAUSED ||
    input.agentStatus === AgentStatuses.REVOKED
  ) {
    blockReasons.push(ReasonCodes.AGENT_INACTIVE);
  }

  if (isOutsideActiveWindow(input.rules, input.now)) {
    blockReasons.push(ReasonCodes.POLICY_EXPIRED);
  }

  if (!includesNormalized(input.rules.allowedAssets, input.request.asset)) {
    blockReasons.push(ReasonCodes.ASSET_NOT_ALLOWED);
  }

  if (!includesNormalized(input.rules.allowedNetworks, input.request.network)) {
    blockReasons.push(ReasonCodes.NETWORK_NOT_ALLOWED);
  }

  if (
    input.rules.allowedCategories.length > 0 &&
    (input.request.category === null ||
      !includesNormalized(
        input.rules.allowedCategories,
        input.request.category,
      ))
  ) {
    blockReasons.push(ReasonCodes.CATEGORY_NOT_ALLOWED);
  }

  if (
    includesNormalized(
      input.rules.providerDenylist,
      input.request.providerId,
    ) ||
    (input.rules.providerAllowlist.length > 0 &&
      !includesNormalized(
        input.rules.providerAllowlist,
        input.request.providerId,
      ))
  ) {
    blockReasons.push(ReasonCodes.PROVIDER_BLOCKED);
  }

  if (!input.trust.verified) {
    blockReasons.push(ReasonCodes.PROVIDER_NOT_VERIFIED);
  }

  const perTxMax = parseBaseUnits(
    input.rules.perTransactionMaxBaseUnits,
    'perTransactionMaxBaseUnits',
  );
  if (amount > perTxMax) {
    blockReasons.push(ReasonCodes.PER_TX_LIMIT_EXCEEDED);
  }

  const spentToday = parseBaseUnits(
    input.risk.spentTodayBaseUnits,
    'spentTodayBaseUnits',
  );
  const dailyBudget = parseBaseUnits(
    input.rules.dailyBudgetBaseUnits,
    'dailyBudgetBaseUnits',
  );
  if (spentToday + amount > dailyBudget) {
    blockReasons.push(ReasonCodes.DAILY_BUDGET_EXCEEDED);
  }

  if (input.rules.monthlyBudgetBaseUnits !== null) {
    const spentMonth = parseBaseUnits(
      input.risk.spentMonthBaseUnits,
      'spentMonthBaseUnits',
    );
    const monthlyBudget = parseBaseUnits(
      input.rules.monthlyBudgetBaseUnits,
      'monthlyBudgetBaseUnits',
    );
    if (spentMonth + amount > monthlyBudget) {
      blockReasons.push(ReasonCodes.MONTHLY_BUDGET_EXCEEDED);
    }
  }

  if (
    input.rules.velocityLimitPerHour !== null &&
    input.risk.requestsInLastHour >= input.rules.velocityLimitPerHour
  ) {
    blockReasons.push(ReasonCodes.VELOCITY_LIMIT_EXCEEDED);
  }

  if (input.risk.isDuplicate) {
    blockReasons.push(ReasonCodes.DUPLICATE_REQUEST);
  }

  if (input.risk.materialRecipientChange) {
    blockReasons.push(ReasonCodes.MATERIAL_RECIPIENT_CHANGE);
  }

  if (input.risk.recentFailedSettlements >= REPEATED_FAILURE_THRESHOLD) {
    blockReasons.push(ReasonCodes.REPEATED_FAILURES);
  }

  if (input.risk.incidentActive) {
    blockReasons.push(ReasonCodes.INCIDENT_ACTIVE);
  }

  const approvalThreshold = parseBaseUnits(
    input.rules.approvalThresholdBaseUnits,
    'approvalThresholdBaseUnits',
  );
  if (amount > approvalThreshold) {
    reviewReasons.push(ReasonCodes.APPROVAL_REQUIRED);
  }

  if (input.risk.materialAmountChange) {
    reviewReasons.push(ReasonCodes.MATERIAL_AMOUNT_CHANGE);
  }

  let decision: Decision;
  let reasonCodes: ReasonCode[];

  if (blockReasons.length > 0) {
    decision = Decisions.BLOCK;
    reasonCodes = unique(blockReasons);
  } else if (reviewReasons.length > 0) {
    decision = Decisions.REVIEW;
    reasonCodes = unique(reviewReasons);
  } else {
    decision = Decisions.ALLOW;
    reasonCodes = [ReasonCodes.ALLOW_WITHIN_POLICY];
  }

  return {
    decision,
    reasonCodes,
    policyVersion: input.policyVersion,
    policyHash: input.policyHash,
    evaluatedAt: input.now.toISOString(),
  };
}

function isOutsideActiveWindow(rules: PolicyRules, now: Date): boolean {
  if (
    rules.activeFrom &&
    now.getTime() < new Date(rules.activeFrom).getTime()
  ) {
    return true;
  }
  if (rules.expiresAt && now.getTime() > new Date(rules.expiresAt).getTime()) {
    return true;
  }
  return false;
}

function includesNormalized(list: string[], value: string): boolean {
  const needle = value.trim().toLowerCase();
  return list.some((entry) => entry.trim().toLowerCase() === needle);
}

function parseBaseUnits(value: string, field: string): bigint {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) {
    throw new Error(`${field} must be a non-negative integer string`);
  }
  return BigInt(value);
}

function unique(codes: ReasonCode[]): ReasonCode[] {
  return [...new Set(codes)];
}
