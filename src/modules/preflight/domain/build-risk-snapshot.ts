import type { RiskSnapshot } from '../../policies/domain/evaluate-policy';

export type RiskFacts = {
  /** True when another payment request already used this fingerprint for the agent. */
  fingerprintSeenBefore: boolean;
  /** Prior payment-request count for the agent inside the velocity window. */
  requestsInLastHour: number;
  /** SETTLED amounts (base units) completed today (UTC). */
  settledTodayBaseUnits: readonly string[];
  /** OPEN budget holds for today (UTC) — reserved but not yet settled. */
  openHoldBaseUnits?: readonly string[];
  /** SETTLED amounts (base units) completed this calendar month (UTC). */
  settledMonthBaseUnits: readonly string[];
  /** FAILED settlements in the recent window. */
  recentFailedSettlements?: number;
  /** Active operational incident for workspace or agent. */
  incidentActive?: boolean;
  materialAmountChange?: boolean;
  materialRecipientChange?: boolean;
};

/** Pure risk projection used by adapters — no I/O. */
export function buildRiskSnapshot(facts: RiskFacts): RiskSnapshot {
  return {
    isDuplicate: facts.fingerprintSeenBefore,
    spentTodayBaseUnits: sumBaseUnits([
      ...facts.settledTodayBaseUnits,
      ...(facts.openHoldBaseUnits ?? []),
    ]),
    spentMonthBaseUnits: sumBaseUnits(facts.settledMonthBaseUnits),
    requestsInLastHour: Math.max(0, Math.floor(facts.requestsInLastHour)),
    recentFailedSettlements: Math.max(
      0,
      Math.floor(facts.recentFailedSettlements ?? 0),
    ),
    incidentActive: Boolean(facts.incidentActive),
    materialAmountChange: Boolean(facts.materialAmountChange),
    materialRecipientChange: Boolean(facts.materialRecipientChange),
  };
}

export function utcDayStart(now: Date): Date {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
}

export function utcMonthStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

export function hourAgo(now: Date): Date {
  return new Date(now.getTime() - 60 * 60 * 1000);
}

function sumBaseUnits(values: readonly string[]): string {
  let total = 0n;
  for (const raw of values) {
    const value = raw.trim();
    if (!/^\d+$/.test(value)) {
      throw new Error(`Invalid base-units amount: ${raw}`);
    }
    total += BigInt(value);
  }
  return total.toString();
}
