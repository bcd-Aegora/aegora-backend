import {
  ApprovalStatuses,
  type ApprovalStatus,
} from '../../approvals/domain/approval-status';
import {
  ALLOW_SETTLEMENT_TTL_MS,
  APPROVAL_SETTLEMENT_TTL_MS,
} from '../../payments/domain/settlement-guard';
import {
  TransactionStatuses,
  type TransactionStatus,
} from '../../payments/domain/transaction-status';
import { Decisions, type Decision } from '../../policies/domain/decision';

/** Without an order ID, how long an identical paid request counts as a repeat. */
export const REPEAT_WINDOW_MS = 24 * 60 * 60 * 1000;

/** What makes two requests the same purchase. */
export type RepeatIdentity = {
  /** Caller's ID for the purchase; null when not supplied. */
  orderId: string | null;
  providerId: string;
  requestFingerprint: string;
};

export type PriorAttempt = {
  decision: Decision;
  policyVersion: number;
  evaluatedAt: Date;
  approval: {
    status: ApprovalStatus;
    expiresAt: Date;
    decidedAt: Date | null;
  } | null;
  /** Null when settlement never recorded a transaction. */
  transactionStatus: TransactionStatus | null;
};

/** An order ID identifies the purchase whatever the price; otherwise match all fields. */
export function repeatMatch(identity: RepeatIdentity) {
  return identity.orderId
    ? { providerId: identity.providerId, orderId: identity.orderId }
    : { requestFingerprint: identity.requestFingerprint, orderId: null };
}

/**
 * A repeat is blocked while the earlier request has paid, may have paid, or can
 * still pay. "Can still pay" follows the settlement guard.
 */
export function blocksRepeat(
  prior: PriorAttempt,
  context: { now: Date; activePolicyVersion: number; hasOrderId: boolean },
): boolean {
  const now = context.now.getTime();

  if (prior.transactionStatus) {
    if (prior.transactionStatus === TransactionStatuses.FAILED) {
      return false;
    }
    return (
      context.hasOrderId || now - prior.evaluatedAt.getTime() < REPEAT_WINDOW_MS
    );
  }

  return canStillPay(prior, context);
}

/** A paid or possibly paid request still counts against the budget. */
export function needsReservation(
  prior: PriorAttempt,
  context: { now: Date; activePolicyVersion: number },
): boolean {
  if (prior.transactionStatus) {
    return prior.transactionStatus !== TransactionStatuses.FAILED;
  }
  // The caller may have read the policy just before a newer one was published.
  return (
    prior.policyVersion > context.activePolicyVersion ||
    canStillPay(prior, context)
  );
}

/** Whether settlement could still accept a request that has no transaction. */
function canStillPay(
  prior: PriorAttempt,
  context: { now: Date; activePolicyVersion: number },
): boolean {
  const now = context.now.getTime();

  if (
    prior.decision === Decisions.BLOCK ||
    prior.policyVersion !== context.activePolicyVersion
  ) {
    return false;
  }
  if (prior.decision === Decisions.ALLOW) {
    return now - prior.evaluatedAt.getTime() < ALLOW_SETTLEMENT_TTL_MS;
  }

  const approval = prior.approval;
  if (approval?.status === ApprovalStatuses.PENDING) {
    return approval.expiresAt.getTime() > now;
  }
  if (approval?.status === ApprovalStatuses.APPROVED && approval.decidedAt) {
    return (
      now - approval.decidedAt.getTime() < APPROVAL_SETTLEMENT_TTL_MS &&
      now < approval.expiresAt.getTime()
    );
  }
  return false;
}
