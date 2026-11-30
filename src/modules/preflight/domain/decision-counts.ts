import type { Decision } from '../../policies/domain/decision';

export type DecisionCounts = Record<Decision, number>;

export type DailyDecisionCounts = { day: string; counts: DecisionCounts };

export function noDecisions(): DecisionCounts {
  return { ALLOW: 0, REVIEW: 0, BLOCK: 0 };
}

/** `[from, to)` covering one UTC day given as YYYY-MM-DD. */
export function utcDayWindow(day: string): { from: Date; to: Date } {
  const from = new Date(`${day}T00:00:00.000Z`);
  const to = new Date(from.getTime() + 24 * 60 * 60 * 1000);
  return { from, to };
}
