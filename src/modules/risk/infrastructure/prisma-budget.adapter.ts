import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import { TransactionStatuses } from '../../payments/domain/transaction-status';
import {
  utcDayStart,
  utcMonthStart,
} from '../../preflight/domain/build-risk-snapshot';
import {
  sumBaseUnitStrings,
  wouldExceedBudget,
} from '../domain/budget-math';
import type {
  BudgetPort,
  ReserveBudgetResult,
  TryReserveBudgetInput,
} from '../ports/budget.port';

@Injectable()
export class PrismaBudgetAdapter implements BudgetPort {
  constructor(private readonly prisma: PrismaService) {}

  async tryReserve(input: TryReserveBudgetInput): Promise<ReserveBudgetResult> {
    const now = input.now ?? new Date();
    const dayStart = utcDayStart(now);
    const monthStart = utcMonthStart(now);
    // One lock per agent so daily + monthly checks cannot race each other.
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
        return {
          ok: true as const,
          paymentRequestId: existing.paymentRequestId,
          alreadyExisted: true,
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
        },
      });

      return {
        ok: true as const,
        paymentRequestId,
        alreadyExisted: false,
      };
    });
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
