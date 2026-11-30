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

export type BudgetPort = {
  /** Atomically admit an ALLOW/REVIEW intent and hold its budget. Idempotent on idempotencyKey. */
  tryReserve(input: TryReserveBudgetInput): Promise<ReserveBudgetResult>;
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
