import type { VaultAssetBalance } from '../ports/agent-vault.reader';
import { assessAgentVault } from './assess-agent-vault';

const NOW = new Date('2026-12-11T15:30:00.000Z');

const usdc = (o: Partial<VaultAssetBalance> = {}): VaultAssetBalance => ({
  symbol: 'USDC',
  address: '0x036cbd53842c5426634e7929541ec2318f3dcf7e',
  balanceBaseUnits: '10000000',
  dailyLimitBaseUnits: '10000000',
  spentTodayBaseUnits: '0',
  ...o,
});

const policy = {
  dailyBudgetBaseUnits: '10000000',
  perTransactionMaxBaseUnits: '2000000',
};

const assess = (o: Partial<Parameters<typeof assessAgentVault>[0]> = {}) =>
  assessAgentVault({
    agentStatus: 'ACTIVE',
    revokedLocally: false,
    vaultPaused: false,
    assets: [usdc()],
    policy,
    now: NOW,
    ...o,
  });

const codes = (o: Partial<Parameters<typeof assessAgentVault>[0]> = {}) =>
  assess(o).issues.map((i) => i.code);

describe('assessAgentVault', () => {
  it('has no issues for a funded, synced, active agent', () => {
    const result = assess();
    expect(result.issues).toEqual([]);
    expect(result.assets[0]).toMatchObject({
      remainingTodayBaseUnits: '10000000',
      spendableNowBaseUnits: '10000000',
    });
  });

  it('resets at the next 00:00 UTC', () => {
    expect(assess().dailyResetAt.toISOString()).toBe(
      '2026-12-12T00:00:00.000Z',
    );
  });

  it('can spend the smaller of balance and what is left of today', () => {
    expect(
      assess({
        assets: [
          usdc({ balanceBaseUnits: '3000000', spentTodayBaseUnits: '8000000' }),
        ],
      }).assets[0],
    ).toMatchObject({
      remainingTodayBaseUnits: '2000000',
      spendableNowBaseUnits: '2000000',
    });
    expect(
      assess({
        assets: [
          usdc({ balanceBaseUnits: '1000000', spentTodayBaseUnits: '0' }),
        ],
      }).assets[0].spendableNowBaseUnits,
    ).toBe('1000000');
  });

  it('never reports a negative remainder when spent exceeds the limit', () => {
    const result = assess({
      assets: [
        usdc({
          dailyLimitBaseUnits: '5000000',
          spentTodayBaseUnits: '9000000',
        }),
      ],
    });
    expect(result.assets[0].remainingTodayBaseUnits).toBe('0');
    expect(result.issues.map((i) => i.code)).toContain('DAILY_LIMIT_USED');
  });

  it('flags an empty vault and a zero daily limit as critical', () => {
    expect(codes({ assets: [usdc({ balanceBaseUnits: '0' })] })).toEqual([
      'VAULT_EMPTY',
    ]);
    expect(codes({ assets: [usdc({ dailyLimitBaseUnits: '0' })] })).toEqual([
      'DAILY_LIMIT_ZERO',
    ]);
  });

  it('accepts a zero daily limit when the budget is zero too', () => {
    expect(
      codes({
        policy: { ...policy, dailyBudgetBaseUnits: '0' },
        assets: [usdc({ dailyLimitBaseUnits: '0' })],
      }),
    ).not.toContain('DAILY_LIMIT_ZERO');
  });

  it('warns when the on-chain limit differs from the budget', () => {
    expect(
      codes({ assets: [usdc({ dailyLimitBaseUnits: '5000000' })] }),
    ).toEqual(['DAILY_LIMIT_MISMATCH']);
  });

  it('warns when the balance cannot cover one maximum payment', () => {
    expect(codes({ assets: [usdc({ balanceBaseUnits: '1999999' })] })).toEqual([
      'BALANCE_BELOW_PER_PAYMENT_MAX',
    ]);
    expect(codes({ assets: [usdc({ balanceBaseUnits: '2000000' })] })).toEqual(
      [],
    );
  });

  it('flags on-chain agent and vault state', () => {
    expect(codes({ agentStatus: 'NONE' })).toEqual(['AGENT_NOT_ON_CHAIN']);
    expect(codes({ agentStatus: 'REVOKED' })).toEqual([
      'AGENT_REVOKED_ON_CHAIN',
    ]);
    expect(codes({ revokedLocally: true })).toEqual(['AGENT_REVOKED_ON_CHAIN']);
    expect(codes({ agentStatus: 'PAUSED' })).toEqual(['AGENT_PAUSED_ON_CHAIN']);
    expect(codes({ vaultPaused: true })).toEqual(['VAULT_PAUSED']);
  });

  it('warns without a policy and skips budget comparisons', () => {
    expect(
      codes({
        policy: null,
        assets: [usdc({ dailyLimitBaseUnits: '5000000' })],
      }),
    ).toEqual(['NO_ACTIVE_POLICY']);
  });

  it('lists critical issues before warnings and tags each with its asset', () => {
    const result = assess({
      agentStatus: 'PAUSED',
      assets: [usdc({ balanceBaseUnits: '0' })],
    });
    expect(result.issues.map((i) => [i.severity, i.asset])).toEqual([
      ['critical', 'USDC'],
      ['warning', null],
    ]);
  });
});
