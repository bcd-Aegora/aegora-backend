import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import { TransactionStatuses } from '../../payments/domain/transaction-status';
import type { RiskSnapshot } from '../../policies/domain/evaluate-policy';
import {
  buildRiskSnapshot,
  hourAgo,
  utcDayStart,
  utcMonthStart,
} from '../domain/build-risk-snapshot';
import type { RiskLookup, RiskPort } from '../ports/risk.port';

/**
 * Deterministic risk facts from payment_requests + settled transactions.
 * Spend is SETTLED-only until atomic reservation lands (see R3 plan).
 */
@Injectable()
export class PrismaRiskAdapter implements RiskPort {
  constructor(private readonly prisma: PrismaService) {}

  async getRiskSnapshot(lookup: RiskLookup): Promise<RiskSnapshot> {
    const now = new Date();
    const sinceHour = hourAgo(now);
    const dayStart = utcDayStart(now);
    const monthStart = utcMonthStart(now);

    const [fingerprintCount, requestsInLastHour, settledRows] =
      await Promise.all([
        this.prisma.paymentRequest.count({
          where: {
            workspaceId: lookup.workspaceId,
            agentId: lookup.agentId,
            requestFingerprint: lookup.requestFingerprint,
          },
        }),
        this.prisma.paymentRequest.count({
          where: {
            workspaceId: lookup.workspaceId,
            agentId: lookup.agentId,
            createdAt: { gte: sinceHour },
          },
        }),
        this.prisma.transaction.findMany({
          where: {
            workspaceId: lookup.workspaceId,
            agentId: lookup.agentId,
            status: TransactionStatuses.SETTLED,
            completedAt: { gte: monthStart },
          },
          select: {
            amountBaseUnits: true,
            completedAt: true,
          },
        }),
      ]);

    const settledTodayBaseUnits = settledRows
      .filter(
        (row) => row.completedAt !== null && row.completedAt >= dayStart,
      )
      .map((row) => row.amountBaseUnits);
    const settledMonthBaseUnits = settledRows.map((row) => row.amountBaseUnits);

    return buildRiskSnapshot({
      fingerprintSeenBefore: fingerprintCount > 0,
      requestsInLastHour,
      settledTodayBaseUnits,
      settledMonthBaseUnits,
    });
  }
}
