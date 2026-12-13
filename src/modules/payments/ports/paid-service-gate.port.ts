import type { SettlementContext } from './settlement-context.port';

export const PAID_SERVICE_GATE = Symbol('PAID_SERVICE_GATE');
export type PaidServiceGate = {
  /** Throws before anything is claimed or authorized. */
  assertPayable(context: SettlementContext): Promise<void>;
};
