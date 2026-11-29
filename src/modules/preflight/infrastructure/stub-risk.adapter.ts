import { Injectable } from '@nestjs/common';
import type { RiskSnapshot } from '../../policies/domain/evaluate-policy';
import type { RiskLookup, RiskPort } from '../ports/risk.port';

/**
 * Zero-risk adapter for focused e2e/module tests that isolate policy paths.
 * Production wiring uses {@link PrismaRiskAdapter}.
 */
@Injectable()
export class StubRiskAdapter implements RiskPort {
  async getRiskSnapshot(_lookup: RiskLookup): Promise<RiskSnapshot> {
    return {
      isDuplicate: false,
      spentTodayBaseUnits: '0',
      spentMonthBaseUnits: '0',
      requestsInLastHour: 0,
      recentFailedSettlements: 0,
      incidentActive: false,
      materialAmountChange: false,
      materialRecipientChange: false,
    };
  }
}
