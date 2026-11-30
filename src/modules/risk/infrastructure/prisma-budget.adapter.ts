import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AppError } from '../../../app/errors/app-error';
import { ErrorCodes } from '../../../app/errors/error-codes';
import type { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import { ALLOW_SETTLEMENT_TTL_MS } from '../../payments/domain/settlement-guard';
import { TransactionStatuses } from '../../payments/domain/transaction-status';
import {
  hourAgo,
  utcDayStart,
  utcMonthStart,
} from '../../preflight/domain/build-risk-snapshot';
import {
  blocksRepeat,
  needsReservation,
  repeatMatch,
} from '../../preflight/domain/repeat-request';
import {
  findAttemptsById,
  findPriorAttempts,
} from '../../preflight/infrastructure/find-prior-attempts';
import { sumBaseUnitStrings, wouldExceedBudget } from '../domain/budget-math';
import {
  SETTLEMENT_CLAIM_TTL_MS,
  type BudgetPort,
  type ReleaseUnspendableInput,
  type ReserveBudgetResult,
  type TryReserveBudgetInput,
} from '../ports/budget.port';

@Injectable()
export class PrismaBudgetAdapter implements BudgetPort {
  constructor(private readonly prisma: PrismaService) {}

  async tryReserve(input: TryReserveBudgetInput): Promise<ReserveBudgetResult> {
    const now = input.now ?? new Date();
    const dayStart = utcDayStart(now);
    const monthStart = utcMonthStart(now);
    // One lock per agent so repeat, velocity and budget checks cannot race.
    const lockKey = `${input.workspaceId}:${input.agentId}:budget`;

    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;

      const existing = await tx.budgetHold.findUnique({
        where: {
          workspaceId_agentId_idempotencyKey: {
            workspaceId: input.workspaceId,
            agentId: input.agentId,
            idempotencyKey: input.idempotencyKey,
          },
        },
      });
      if (existing) {
        if (
          existing.requestFingerprint &&
          existing.requestFingerprint !== input.repeat.requestFingerprint
        ) {
          throw new AppError(
            ErrorCodes.IDEMPOTENCY_KEY_REUSE,
            'Idempotency key was reused with a different payment request',
            409,
          );
        }
        return {
          ok: true as const,
          paymentRequestId: existing.paymentRequestId,
          alreadyExisted: true,
        };
      }

      if (await repeatsLiveRequest(tx, input, now)) {
        return { ok: false as const, reason: 'DUPLICATE_REQUEST' as const };
      }
      if (
        input.velocityLimitPerHour !== null &&
        (await countRequestsSince(tx, input, hourAgo(now))) >=
          input.velocityLimitPerHour
      ) {
        return {
          ok: false as const,
          reason: 'VELOCITY_LIMIT_EXCEEDED' as const,
        };
      }

      const [openDay, settledDay, openMonth, settledMonth] = await Promise.all([
        tx.budgetHold.findMany({
          where: {
            workspaceId: input.workspaceId,
            agentId: input.agentId,
            dayUtc: dayStart,
            status: 'OPEN',
          },
          select: { amountBaseUnits: true },
        }),
        tx.transaction.findMany({
          where: {
            workspaceId: input.workspaceId,
            agentId: input.agentId,
            status: TransactionStatuses.SETTLED,
            completedAt: { gte: dayStart },
          },
          select: { amountBaseUnits: true },
        }),
        tx.budgetHold.findMany({
          where: {
            workspaceId: input.workspaceId,
            agentId: input.agentId,
            dayUtc: { gte: monthStart },
            status: 'OPEN',
          },
          select: { amountBaseUnits: true },
        }),
        tx.transaction.findMany({
          where: {
            workspaceId: input.workspaceId,
            agentId: input.agentId,
            status: TransactionStatuses.SETTLED,
            completedAt: { gte: monthStart },
          },
          select: { amountBaseUnits: true },
        }),
      ]);

      const spentDay = sumBaseUnitStrings([
        ...openDay.map((h) => h.amountBaseUnits),
        ...settledDay.map((t) => t.amountBaseUnits),
      ]);
      if (
        wouldExceedBudget({
          spentAndReservedBaseUnits: spentDay,
          amountBaseUnits: input.amountBaseUnits,
          budgetBaseUnits: input.dailyBudgetBaseUnits,
          field: 'dailyBudgetBaseUnits',
        })
      ) {
        return { ok: false as const, reason: 'DAILY_BUDGET_EXCEEDED' as const };
      }

      const monthlyLimit = input.monthlyBudgetBaseUnits?.trim();
      if (monthlyLimit) {
        const spentMonth = sumBaseUnitStrings([
          ...openMonth.map((h) => h.amountBaseUnits),
          ...settledMonth.map((t) => t.amountBaseUnits),
        ]);
        if (
          wouldExceedBudget({
            spentAndReservedBaseUnits: spentMonth,
            amountBaseUnits: input.amountBaseUnits,
            budgetBaseUnits: monthlyLimit,
            field: 'monthlyBudgetBaseUnits',
          })
        ) {
          return {
            ok: false as const,
            reason: 'MONTHLY_BUDGET_EXCEEDED' as const,
          };
        }
      }

      const paymentRequestId = randomUUID();
      await tx.budgetHold.create({
        data: {
          workspaceId: input.workspaceId,
          agentId: input.agentId,
          idempotencyKey: input.idempotencyKey,
          paymentRequestId,
          amountBaseUnits: input.amountBaseUnits.trim(),
          dayUtc: dayStart,
          status: 'OPEN',
          createdAt: now,
          ...input.repeat,
        },
      });

      return {
        ok: true as const,
        paymentRequestId,
        alreadyExisted: false,
      };
    });
  }

  /**
   * Both updates here and in claimForSettlement are conditional, so a hold
   * claimed after it was read is left alone.
   */
  async releaseUnspendable(input: ReleaseUnspendableInput): Promise<void> {
    const { workspaceId, agentId, now } = input;
    const open = await this.prisma.budgetHold.findMany({
      where: {
        workspaceId,
        agentId,
        status: 'OPEN',
        // Older holds no longer count against any budget window.
        dayUtc: { gte: utcMonthStart(now) },
      },
      select: { paymentRequestId: true, createdAt: true },
    });
    if (open.length === 0) {
      return;
    }

    const attempts = new Map(
      (
        await findAttemptsById(
          this.prisma,
          open.map((hold) => hold.paymentRequestId),
        )
      ).map((attempt) => [attempt.paymentRequestId, attempt]),
    );
    const spent: string[] = [];
    const neverStored: string[] = [];
    for (const hold of open) {
      const attempt = attempts.get(hold.paymentRequestId);
      if (attempt) {
        if (!needsReservation(attempt, input)) {
          spent.push(hold.paymentRequestId);
        }
      } else if (
        now.getTime() - hold.createdAt.getTime() >=
        ALLOW_SETTLEMENT_TTL_MS
      ) {
        neverStored.push(hold.paymentRequestId);
      }
    }

    if (spent.length > 0) {
      await this.prisma.budgetHold.updateMany({
        where: {
          paymentRequestId: { in: spent },
          status: 'OPEN',
          OR: [
            { settlementClaimedAt: null },
            {
              settlementClaimedAt: {
                lte: new Date(now.getTime() - SETTLEMENT_CLAIM_TTL_MS),
              },
            },
          ],
        },
        data: { status: 'RELEASED' },
      });
    }
    // Deleted, not released, so a retry with the same key is admitted afresh.
    if (neverStored.length > 0) {
      await this.prisma.budgetHold.deleteMany({
        where: { paymentRequestId: { in: neverStored }, status: 'OPEN' },
      });
    }
  }

  async claimForSettlement(
    paymentRequestId: string,
    now: Date,
  ): Promise<boolean> {
    const { count } = await this.prisma.budgetHold.updateMany({
      where: { paymentRequestId, status: 'OPEN' },
      data: { settlementClaimedAt: now },
    });
    return count === 1;
  }

  async commit(paymentRequestId: string): Promise<void> {
    await this.prisma.budgetHold.updateMany({
      where: { paymentRequestId, status: 'OPEN' },
      data: { status: 'COMMITTED' },
    });
  }

  async release(paymentRequestId: string): Promise<void> {
    await this.prisma.budgetHold.updateMany({
      where: { paymentRequestId, status: 'OPEN' },
      data: { status: 'RELEASED' },
    });
  }

  async sumOpenHoldsBaseUnits(
    workspaceId: string,
    agentId: string,
    dayStart: Date,
  ): Promise<string> {
    const rows = await this.prisma.budgetHold.findMany({
      where: {
        workspaceId,
        agentId,
        dayUtc: { gte: dayStart },
        status: 'OPEN',
      },
      select: { amountBaseUnits: true },
    });
    return sumBaseUnitStrings(rows.map((r) => r.amountBaseUnits));
  }
}

/**
 * A hold exists from the moment a request is admitted, slightly before the
 * request itself is stored, so both are checked. Holds are read first.
 */
async function repeatsLiveRequest(
  tx: Prisma.TransactionClient,
  input: TryReserveBudgetInput,
  now: Date,
): Promise<boolean> {
  const owner = { workspaceId: input.workspaceId, agentId: input.agentId };
  const recentHolds = await tx.budgetHold.findMany({
    where: {
      ...owner,
      ...repeatMatch(input.repeat),
      status: 'OPEN',
      createdAt: { gt: new Date(now.getTime() - ALLOW_SETTLEMENT_TTL_MS) },
    },
    select: { paymentRequestId: true },
  });
  const priors = await findPriorAttempts(
    tx,
    { ...owner, ...input.repeat },
    now,
  );
  const stored = new Set(priors.map((prior) => prior.paymentRequestId));

  return (
    recentHolds.some((hold) => !stored.has(hold.paymentRequestId)) ||
    priors.some((prior) =>
      blocksRepeat(prior, {
        now,
        activePolicyVersion: input.activePolicyVersion,
        hasOrderId: input.repeat.orderId !== null,
      }),
    )
  );
}

/** Stored requests plus admitted ones not stored yet, each counted once. */
async function countRequestsSince(
  tx: Prisma.TransactionClient,
  input: TryReserveBudgetInput,
  since: Date,
): Promise<number> {
  const where = {
    workspaceId: input.workspaceId,
    agentId: input.agentId,
    createdAt: { gte: since },
  };
  const holds = await tx.budgetHold.findMany({
    where,
    select: { paymentRequestId: true },
  });
  const requests = await tx.paymentRequest.findMany({
    where,
    select: { id: true },
  });
  return new Set([
    ...holds.map((hold) => hold.paymentRequestId),
    ...requests.map((request) => request.id),
  ]).size;
}
