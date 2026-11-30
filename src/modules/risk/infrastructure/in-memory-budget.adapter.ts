import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AppError } from '../../../app/errors/app-error';
import { ErrorCodes } from '../../../app/errors/error-codes';
import { ALLOW_SETTLEMENT_TTL_MS } from '../../payments/domain/settlement-guard';
import {
  hourAgo,
  utcDayStart,
  utcMonthStart,
} from '../../preflight/domain/build-risk-snapshot';
import {
  REPEAT_WINDOW_MS,
  repeatMatch,
} from '../../preflight/domain/repeat-request';
import {
  parseBaseUnits,
  sumBaseUnitStrings,
  wouldExceedBudget,
} from '../domain/budget-math';
import {
  SETTLEMENT_CLAIM_TTL_MS,
  type BudgetPort,
  type ReleaseUnspendableInput,
  type ReserveBudgetResult,
  type TryReserveBudgetInput,
} from '../ports/budget.port';

type HoldStatus = 'OPEN' | 'COMMITTED' | 'RELEASED';

type Hold = {
  paymentRequestId: string;
  workspaceId: string;
  agentId: string;
  idempotencyKey: string;
  amountBaseUnits: string;
  dayUtc: string; // YYYY-MM-DD
  status: HoldStatus;
  repeat: TryReserveBudgetInput['repeat'];
  createdAt: Date;
  settlementClaimedAt: Date | null;
};

@Injectable()
export class InMemoryBudgetAdapter implements BudgetPort {
  private readonly byPaymentRequestId = new Map<string, Hold>();
  private readonly byIdempotency = new Map<string, string>();
  /** Serialize reserve checks so concurrent awaits cannot overspend. */
  private lock: Promise<void> = Promise.resolve();

  clear(): void {
    this.byPaymentRequestId.clear();
    this.byIdempotency.clear();
    this.lock = Promise.resolve();
  }

  async tryReserve(input: TryReserveBudgetInput): Promise<ReserveBudgetResult> {
    return this.withLock(() => this.tryReserveExclusive(input));
  }

  private tryReserveExclusive(
    input: TryReserveBudgetInput,
  ): ReserveBudgetResult {
    const idemKey = idemMapKey(
      input.workspaceId,
      input.agentId,
      input.idempotencyKey,
    );
    const existingId = this.byIdempotency.get(idemKey);
    if (existingId) {
      const existing = this.byPaymentRequestId.get(existingId)!;
      if (
        existing.repeat.requestFingerprint !== input.repeat.requestFingerprint
      ) {
        throw new AppError(
          ErrorCodes.IDEMPOTENCY_KEY_REUSE,
          'Idempotency key was reused with a different payment request',
          409,
        );
      }
      return {
        ok: true,
        paymentRequestId: existing.paymentRequestId,
        alreadyExisted: true,
      };
    }

    const now = input.now ?? new Date();
    const dayStart = utcDayStart(now);
    const monthStart = utcMonthStart(now);
    const dayKey = dayStart.toISOString().slice(0, 10);

    const holds = [...this.byPaymentRequestId.values()].filter(
      (hold) =>
        hold.workspaceId === input.workspaceId &&
        hold.agentId === input.agentId,
    );
    if (holds.some((hold) => isRepeatOf(hold, input, now))) {
      return { ok: false, reason: 'DUPLICATE_REQUEST' };
    }
    if (
      input.velocityLimitPerHour !== null &&
      holds.filter((hold) => hold.createdAt >= hourAgo(now)).length >=
        input.velocityLimitPerHour
    ) {
      return { ok: false, reason: 'VELOCITY_LIMIT_EXCEEDED' };
    }

    const spentDay = sumBaseUnitStrings([
      this.sumHoldsSync(input.workspaceId, input.agentId, dayStart, 'OPEN'),
      this.sumHoldsSync(
        input.workspaceId,
        input.agentId,
        dayStart,
        'COMMITTED',
      ),
    ]);
    if (
      wouldExceedBudget({
        spentAndReservedBaseUnits: spentDay,
        amountBaseUnits: input.amountBaseUnits,
        budgetBaseUnits: input.dailyBudgetBaseUnits,
        field: 'dailyBudgetBaseUnits',
      })
    ) {
      return { ok: false, reason: 'DAILY_BUDGET_EXCEEDED' };
    }

    const monthlyLimit = input.monthlyBudgetBaseUnits?.trim();
    if (monthlyLimit) {
      const spentMonth = sumBaseUnitStrings([
        this.sumHoldsSync(input.workspaceId, input.agentId, monthStart, 'OPEN'),
        this.sumHoldsSync(
          input.workspaceId,
          input.agentId,
          monthStart,
          'COMMITTED',
        ),
      ]);
      if (
        wouldExceedBudget({
          spentAndReservedBaseUnits: spentMonth,
          amountBaseUnits: input.amountBaseUnits,
          budgetBaseUnits: monthlyLimit,
          field: 'monthlyBudgetBaseUnits',
        })
      ) {
        return { ok: false, reason: 'MONTHLY_BUDGET_EXCEEDED' };
      }
    }

    const paymentRequestId = randomUUID();
    const hold: Hold = {
      paymentRequestId,
      workspaceId: input.workspaceId,
      agentId: input.agentId,
      idempotencyKey: input.idempotencyKey,
      amountBaseUnits: input.amountBaseUnits.trim(),
      dayUtc: dayKey,
      status: 'OPEN',
      repeat: input.repeat,
      createdAt: now,
      settlementClaimedAt: null,
    };
    this.byPaymentRequestId.set(paymentRequestId, hold);
    this.byIdempotency.set(idemKey, paymentRequestId);
    return { ok: true, paymentRequestId, alreadyExisted: false };
  }

  private async withLock<T>(fn: () => T | Promise<T>): Promise<T> {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const previous = this.lock;
    this.lock = previous.then(() => gate);
    await previous;
    try {
      return await fn();
    } finally {
      release();
    }
  }

  /**
   * Holds stand in for stored requests here, so only age is known: an open hold
   * lasts as long as an ALLOW can be settled.
   */
  async releaseUnspendable(input: ReleaseUnspendableInput): Promise<void> {
    const now = input.now.getTime();
    for (const [paymentRequestId, hold] of this.byPaymentRequestId) {
      const claimed =
        hold.settlementClaimedAt !== null &&
        now - hold.settlementClaimedAt.getTime() < SETTLEMENT_CLAIM_TTL_MS;
      if (
        hold.workspaceId === input.workspaceId &&
        hold.agentId === input.agentId &&
        hold.status === 'OPEN' &&
        !claimed &&
        now - hold.createdAt.getTime() >= ALLOW_SETTLEMENT_TTL_MS
      ) {
        await this.release(paymentRequestId);
      }
    }
  }

  async claimForSettlement(
    paymentRequestId: string,
    now: Date,
  ): Promise<boolean> {
    const hold = this.byPaymentRequestId.get(paymentRequestId);
    if (!hold || hold.status !== 'OPEN') {
      return false;
    }
    hold.settlementClaimedAt = now;
    return true;
  }

  async commit(paymentRequestId: string): Promise<void> {
    const hold = this.byPaymentRequestId.get(paymentRequestId);
    if (!hold || hold.status !== 'OPEN') {
      return;
    }
    hold.status = 'COMMITTED';
  }

  async release(paymentRequestId: string): Promise<void> {
    const hold = this.byPaymentRequestId.get(paymentRequestId);
    if (!hold || hold.status !== 'OPEN') {
      return;
    }
    hold.status = 'RELEASED';
  }

  async sumOpenHoldsBaseUnits(
    workspaceId: string,
    agentId: string,
    dayStart: Date,
  ): Promise<string> {
    return this.sumHoldsSync(workspaceId, agentId, dayStart, 'OPEN');
  }

  /** Test helper: settled exposure counted like Prisma (COMMITTED holds). */
  sumCommittedBaseUnits(
    workspaceId: string,
    agentId: string,
    dayStart: Date,
  ): string {
    return this.sumHoldsSync(workspaceId, agentId, dayStart, 'COMMITTED');
  }

  private sumHoldsSync(
    workspaceId: string,
    agentId: string,
    fromDay: Date,
    status: HoldStatus,
  ): string {
    const fromKey = fromDay.toISOString().slice(0, 10);
    const amounts: string[] = [];
    for (const hold of this.byPaymentRequestId.values()) {
      if (
        hold.workspaceId === workspaceId &&
        hold.agentId === agentId &&
        hold.dayUtc >= fromKey &&
        hold.status === status
      ) {
        amounts.push(hold.amountBaseUnits);
      }
    }
    return sumBaseUnitStrings(amounts);
  }
}

/** Holds stand in for stored requests here: open ones block while payable. */
function isRepeatOf(
  hold: Hold,
  input: TryReserveBudgetInput,
  now: Date,
): boolean {
  const match = Object.entries(repeatMatch(input.repeat)) as [
    keyof Hold['repeat'],
    string | null,
  ][];
  if (!match.every(([field, value]) => hold.repeat[field] === value)) {
    return false;
  }
  const age = now.getTime() - hold.createdAt.getTime();
  if (hold.status === 'OPEN') {
    return age < ALLOW_SETTLEMENT_TTL_MS;
  }
  return (
    hold.status === 'COMMITTED' &&
    (input.repeat.orderId !== null || age < REPEAT_WINDOW_MS)
  );
}

function idemMapKey(
  workspaceId: string,
  agentId: string,
  idempotencyKey: string,
): string {
  return `${workspaceId}::${agentId}::${idempotencyKey}`;
}

/** Re-export for tests that assert parse behavior. */
export { parseBaseUnits };
