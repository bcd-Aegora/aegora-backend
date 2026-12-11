import { ApprovalStatuses } from '../../approvals/domain/approval-status';
import { Decisions } from '../../policies/domain/decision';
import {
  blocksRepeat,
  needsReservation,
  type PriorAttempt,
} from './repeat-request';

const MINUTE = 60_000;
const evaluatedAt = new Date('2026-12-11T00:00:00.000Z');
const at = (offsetMs: number) => new Date(evaluatedAt.getTime() + offsetMs);

/** Approved REVIEW with no transaction yet. Approval expires at +60 min. */
function approvedReview(decidedAtMs: number): PriorAttempt {
  return {
    decision: Decisions.REVIEW,
    policyVersion: 1,
    evaluatedAt,
    approval: {
      status: ApprovalStatuses.APPROVED,
      expiresAt: at(60 * MINUTE),
      decidedAt: at(decidedAtMs),
    },
    transactionStatus: null,
  };
}

describe('approved REVIEW that has not paid', () => {
  it('still blocks a repeat while the approval is unexpired', () => {
    expect(
      blocksRepeat(approvedReview(10 * MINUTE), {
        now: at(20 * MINUTE),
        activePolicyVersion: 1,
        hasOrderId: false,
      }),
    ).toBe(true);
  });

  it('does not block a repeat once the approval has expired', () => {
    expect(
      blocksRepeat(approvedReview(50 * MINUTE), {
        now: at(61 * MINUTE),
        activePolicyVersion: 1,
        hasOrderId: false,
      }),
    ).toBe(false);
  });

  it('needs no budget reservation once the approval has expired', () => {
    expect(
      needsReservation(approvedReview(50 * MINUTE), {
        now: at(61 * MINUTE),
        activePolicyVersion: 1,
      }),
    ).toBe(false);
  });
});
