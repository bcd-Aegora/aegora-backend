import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import { TransactionStatuses } from '../../payments/domain/transaction-status';
import { utcDayStart } from '../../preflight/domain/build-risk-snapshot';
import {
  sumBaseUnitStrings,
  wouldExceedDailyBudget,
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
    const lockKey = `${input.workspaceId}:${input.agentId}:${dayStart.toISOString().slice(0, 10)}`;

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

      const openHolds = await tx.budgetHold.findMany({
        where: {
          workspaceId: input.workspaceId,
          agentId: input.agentId,
          dayUtc: dayStart,
          status: 'OPEN',
        },
        select: { amountBaseUnits: true },
      });
      const settled = await tx.transaction.findMany({
        where: {
          workspaceId: input.workspaceId,
          agentId: input.agentId,
          status: TransactionStatuses.SETTLED,
          completedAt: { gte: dayStart },
        },
        select: { amountBaseUnits: true },
      });

      const spentAndReserved = sumBaseUnitStrings([
        ...openHolds.map((h) => h.amountBaseUnits),
        ...settled.map((t) => t.amountBaseUnits),
      ]);

      if (
        wouldExceedDailyBudget({
          spentAndReservedBaseUnits: spentAndReserved,
          amountBaseUnits: input.amountBaseUnits,
          dailyBudgetBaseUnits: input.dailyBudgetBaseUnits,
        })
      ) {
        return { ok: false as const, reason: 'DAILY_BUDGET_EXCEEDED' as const };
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
        dayUtc: dayStart,
        status: 'OPEN',
      },
      select: { amountBaseUnits: true },
    });
    return sumBaseUnitStrings(rows.map((r) => r.amountBaseUnits));
  }
}
