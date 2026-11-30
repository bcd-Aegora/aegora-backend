import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import { ApprovalStatuses } from '../../approvals/domain/approval-status';
import { TransactionStatuses } from '../../payments/domain/transaction-status';
import { Decisions } from '../../policies/domain/decision';
import type { RiskSnapshot } from '../../policies/domain/evaluate-policy';
import {
  buildRiskSnapshot,
  hourAgo,
  utcDayStart,
  utcMonthStart,
} from '../domain/build-risk-snapshot';
import { dayAgo, materialChangeFlags } from '../domain/material-change';
import type { RiskLookup, RiskPort } from '../ports/risk.port';

/**
 * Deterministic risk facts from payment_requests, txs, budget holds, and incidents.
 */
@Injectable()
export class PrismaRiskAdapter implements RiskPort {
  constructor(private readonly prisma: PrismaService) {}

  async getRiskSnapshot(lookup: RiskLookup): Promise<RiskSnapshot> {
    const now = new Date();
    const sinceHour = hourAgo(now);
    const sinceDay = dayAgo(now);
    const dayStart = utcDayStart(now);
    const monthStart = utcMonthStart(now);

    const [
      fingerprintCount,
      requestsInLastHour,
      settledRows,
      openHoldsToday,
      openHoldsMonth,
      recentFailedSettlements,
      activeIncidents,
      relatedPrior,
    ] = await Promise.all([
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
      this.prisma.budgetHold.findMany({
        where: {
          workspaceId: lookup.workspaceId,
          agentId: lookup.agentId,
          dayUtc: dayStart,
          status: 'OPEN',
        },
        select: { amountBaseUnits: true },
      }),
      this.prisma.budgetHold.findMany({
        where: {
          workspaceId: lookup.workspaceId,
          agentId: lookup.agentId,
          dayUtc: { gte: monthStart },
          status: 'OPEN',
        },
        select: { amountBaseUnits: true },
      }),
      this.prisma.transaction.count({
        where: {
          workspaceId: lookup.workspaceId,
          agentId: lookup.agentId,
          status: TransactionStatuses.FAILED,
          completedAt: { gte: sinceHour },
        },
      }),
      this.prisma.riskIncident.count({
        where: {
          workspaceId: lookup.workspaceId,
          status: 'ACTIVE',
          OR: [{ agentId: null }, { agentId: lookup.agentId }],
        },
      }),
      this.prisma.paymentRequest.findFirst({
        where: {
          workspaceId: lookup.workspaceId,
          agentId: lookup.agentId,
          providerId: lookup.providerId,
          createdAt: { gte: sinceDay },
          NOT: { requestFingerprint: lookup.requestFingerprint },
          // Only accepted payments set the baseline, so a blocked or
          // unapproved request cannot make its own change look normal.
          OR: [
            { decision: { is: { decision: Decisions.ALLOW } } },
            { approval: { is: { status: ApprovalStatuses.APPROVED } } },
          ],
        },
        orderBy: { createdAt: 'desc' },
        select: {
          amountBaseUnits: true,
          payToSnapshot: true,
          requestFingerprint: true,
        },
      }),
    ]);

    const settledTodayBaseUnits = settledRows
      .filter((row) => row.completedAt !== null && row.completedAt >= dayStart)
      .map((row) => row.amountBaseUnits);
    const settledMonthBaseUnits = settledRows.map((row) => row.amountBaseUnits);
    const change = materialChangeFlags({
      amountBaseUnits: lookup.amountBaseUnits,
      payTo: lookup.payTo,
      requestFingerprint: lookup.requestFingerprint,
      prior: relatedPrior,
    });

    return buildRiskSnapshot({
      fingerprintSeenBefore: fingerprintCount > 0,
      requestsInLastHour,
      settledTodayBaseUnits,
      openHoldBaseUnits: openHoldsToday.map((h) => h.amountBaseUnits),
      settledMonthBaseUnits: [
        ...settledMonthBaseUnits,
        ...openHoldsMonth.map((h) => h.amountBaseUnits),
      ],
      recentFailedSettlements,
      incidentActive: activeIncidents > 0,
      materialAmountChange: change.materialAmountChange,
      materialRecipientChange: change.materialRecipientChange,
    });
  }
}
