import { Injectable } from '@nestjs/common';
import type { RiskSnapshot } from '../../policies/domain/evaluate-policy';
import { buildRiskSnapshot, hourAgo } from '../domain/build-risk-snapshot';
import { dayAgo, materialChangeFlags } from '../domain/material-change';
import type { RiskLookup, RiskPort } from '../ports/risk.port';
import { InMemoryPreflightDecisionRepository } from './in-memory-preflight-decision.repository';

/**
 * Mirrors {@link PrismaRiskAdapter} for HTTP e2e without Postgres:
 * fingerprint duplicate + velocity + material change from in-memory preflight rows.
 * Spend windows stay zero here (no settlement ledger in those tests).
 */
@Injectable()
export class InMemoryRiskAdapter implements RiskPort {
  constructor(
    private readonly decisions: InMemoryPreflightDecisionRepository,
  ) {}

  async getRiskSnapshot(lookup: RiskLookup): Promise<RiskSnapshot> {
    const now = new Date();
    const prior = await this.decisions.findRelatedPrior({
      workspaceId: lookup.workspaceId,
      agentId: lookup.agentId,
      providerId: lookup.providerId,
      requestFingerprint: lookup.requestFingerprint,
      since: dayAgo(now),
    });
    const change = materialChangeFlags({
      amountBaseUnits: lookup.amountBaseUnits,
      payTo: lookup.payTo,
      requestFingerprint: lookup.requestFingerprint,
      prior,
    });
    return buildRiskSnapshot({
      fingerprintSeenBefore:
        this.decisions.countByFingerprint(
          lookup.workspaceId,
          lookup.agentId,
          lookup.requestFingerprint,
        ) > 0,
      requestsInLastHour: this.decisions.countCreatedSince(
        lookup.workspaceId,
        lookup.agentId,
        hourAgo(now),
      ),
      settledTodayBaseUnits: [],
      settledMonthBaseUnits: [],
      materialAmountChange: change.materialAmountChange,
      materialRecipientChange: change.materialRecipientChange,
    });
  }
}
