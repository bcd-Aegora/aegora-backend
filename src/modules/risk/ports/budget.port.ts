import type { RepeatIdentity } from '../../preflight/domain/repeat-request';

export const BUDGET_PORT = Symbol('BUDGET_PORT');

export type TryReserveBudgetInput = {
  workspaceId: string;
  agentId: string;
  idempotencyKey: string;
  amountBaseUnits: string;
  dailyBudgetBaseUnits: string;
  /** When set, also enforce monthly budget under the same atomic reserve. */
  monthlyBudgetBaseUnits?: string | null;
  /** Rechecked under the same lock, so simultaneous requests cannot slip by. */
  repeat: RepeatIdentity;
  activePolicyVersion: number;
  velocityLimitPerHour: number | null;
  now?: Date;
};

export type ReserveBudgetResult =
  | {
      ok: true;
      paymentRequestId: string;
      /** True when this idempotency key already held a reservation. */
      alreadyExisted: boolean;
    }
  | {
      ok: false;
      reason:
        | 'DUPLICATE_REQUEST'
        | 'VELOCITY_LIMIT_EXCEEDED'
        | 'DAILY_BUDGET_EXCEEDED'
        | 'MONTHLY_BUDGET_EXCEEDED';
    };

export type ReleaseUnspendableInput = {
  workspaceId: string;
  agentId: string;
  activePolicyVersion: number;
  now: Date;
};

/** How long a settlement claim protects a hold with no transaction recorded. */
export const SETTLEMENT_CLAIM_TTL_MS = 15 * 60 * 1000;

export type BudgetPort = {
  /** Atomically admit an ALLOW/REVIEW intent and hold its budget. Idempotent on idempotencyKey. */
  tryReserve(input: TryReserveBudgetInput): Promise<ReserveBudgetResult>;
  /** Free OPEN holds whose request can no longer be paid. */
  releaseUnspendable(input: ReleaseUnspendableInput): Promise<void>;
  /**
   * Called before paying. False when the hold is no longer OPEN, so its budget
   * may already be spent elsewhere.
   */
  claimForSettlement(paymentRequestId: string, now: Date): Promise<boolean>;
  /** Move OPEN hold → COMMITTED after successful settlement. */
  commit(paymentRequestId: string): Promise<void>;
  /** Move OPEN hold → RELEASED (reject, failed settle, or abandon). */
  release(paymentRequestId: string): Promise<void>;
  /** OPEN hold totals for the agent on/after the given UTC day start. */
  sumOpenHoldsBaseUnits(
    workspaceId: string,
    agentId: string,
    dayStart: Date,
  ): Promise<string>;
};
