export const BUDGET_PORT = Symbol('BUDGET_PORT');

export type TryReserveBudgetInput = {
  workspaceId: string;
  agentId: string;
  idempotencyKey: string;
  amountBaseUnits: string;
  dailyBudgetBaseUnits: string;
  now?: Date;
};

export type ReserveBudgetResult =
  | {
      ok: true;
      paymentRequestId: string;
      /** True when this idempotency key already held a reservation. */
      alreadyExisted: boolean;
    }
  | { ok: false; reason: 'DAILY_BUDGET_EXCEEDED' };

export type BudgetPort = {
  /** Atomically hold daily budget for an ALLOW/REVIEW intent. Idempotent on idempotencyKey. */
  tryReserve(input: TryReserveBudgetInput): Promise<ReserveBudgetResult>;
  /** Move OPEN hold → COMMITTED after successful settlement. */
  commit(paymentRequestId: string): Promise<void>;
  /** Move OPEN hold → RELEASED (reject, failed settle, or abandon). */
  release(paymentRequestId: string): Promise<void>;
  /** OPEN hold totals for the agent on the UTC day (for risk snapshot). */
  sumOpenHoldsBaseUnits(
    workspaceId: string,
    agentId: string,
    dayStart: Date,
  ): Promise<string>;
};
