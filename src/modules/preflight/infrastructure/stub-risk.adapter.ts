import { Injectable } from '@nestjs/common';
import type { RiskSnapshot } from '../../policies/domain/evaluate-policy';
import type { RiskLookup, RiskPort } from '../ports/risk.port';

/** Temporary adapter until spend/velocity tracking lands. */
@Injectable()
export class StubRiskAdapter implements RiskPort {
  async getRiskSnapshot(_lookup: RiskLookup): Promise<RiskSnapshot> {
    return {
      isDuplicate: false,
      spentTodayBaseUnits: '0',
      spentMonthBaseUnits: '0',
      requestsInLastHour: 0,
    };
  }
}
