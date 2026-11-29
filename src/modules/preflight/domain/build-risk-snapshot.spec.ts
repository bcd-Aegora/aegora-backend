import {
  buildRiskSnapshot,
  hourAgo,
  utcDayStart,
  utcMonthStart,
} from './build-risk-snapshot';

describe('buildRiskSnapshot', () => {
  it('flags duplicates and sums settled spend plus open holds', () => {
    const snapshot = buildRiskSnapshot({
      fingerprintSeenBefore: true,
      requestsInLastHour: 3,
      settledTodayBaseUnits: ['100', '250'],
      openHoldBaseUnits: ['50'],
      settledMonthBaseUnits: ['100', '250', '50'],
    });

    expect(snapshot).toEqual({
      isDuplicate: true,
      spentTodayBaseUnits: '400',
      spentMonthBaseUnits: '400',
      requestsInLastHour: 3,
      recentFailedSettlements: 0,
      incidentActive: false,
      materialAmountChange: false,
      materialRecipientChange: false,
    });
  });

  it('rejects non-integer money strings', () => {
    expect(() =>
      buildRiskSnapshot({
        fingerprintSeenBefore: false,
        requestsInLastHour: 0,
        settledTodayBaseUnits: ['1.5'],
        settledMonthBaseUnits: [],
      }),
    ).toThrow(/Invalid base-units/);
  });
});

describe('UTC window helpers', () => {
  const now = new Date('2026-11-12T15:30:00.000Z');

  it('computes day/month/hour windows in UTC', () => {
    expect(utcDayStart(now).toISOString()).toBe('2026-11-12T00:00:00.000Z');
    expect(utcMonthStart(now).toISOString()).toBe('2026-11-01T00:00:00.000Z');
    expect(hourAgo(now).toISOString()).toBe('2026-11-12T14:30:00.000Z');
  });
});
