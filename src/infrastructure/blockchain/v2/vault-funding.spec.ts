import {
  VaultFunding,
  parseTokenAmount,
  type VaultFundingRequest,
  type VaultFundingState,
} from './vault-funding';

const USDC = (whole: number) => BigInt(Math.round(whole * 1_000_000));

function state(overrides: Partial<VaultFundingState> = {}): VaultFundingState {
  return {
    fundManager: '0x5555555555555555555555555555555555555555',
    vault: '0x6666666666666666666666666666666666666666',
    symbol: 'USDC',
    decimals: 6,
    agentStatus: 'ACTIVE',
    revokedLocally: false,
    vaultPaused: false,
    assetAllowed: true,
    hasFundManagerRole: true,
    gasBalance: 10n ** 16n,
    tokenBalance: USDC(20),
    allowance: 0n,
    agentBalance: 0n,
    dailyLimit: 0n,
    spentToday: 0n,
    depositCap: 0n,
    totalAccounted: 0n,
    ...overrides,
  };
}

function request(
  overrides: Partial<VaultFundingRequest> = {},
): VaultFundingRequest {
  return {
    agentId: 'agt_1',
    asset: '0x036CbD53842c5426634e7929541eC2318f3dCF7e',
    deposit: USDC(5),
    dailyLimit: USDC(5),
    ...overrides,
  };
}

describe('parseTokenAmount', () => {
  it.each([
    ['5', 5_000_000n],
    ['0.25', 250_000n],
    ['0.000001', 1n],
    [' 12 ', 12_000_000n],
    ['0', 0n],
  ])('%p is %p base units at 6 decimals', (text, expected) => {
    expect(parseTokenAmount(text, 6)).toBe(expected);
  });

  it.each(['', '-1', '1e6', '1,5', '.5', '5.', 'five', '0x10'])(
    'refuses %p',
    (text) => {
      expect(() => parseTokenAmount(text, 6)).toThrow('is not an amount');
    },
  );

  it('refuses more decimal places than the token has', () => {
    expect(() => parseTokenAmount('0.0000001', 6)).toThrow(
      'more than 6 decimal places',
    );
  });
});

describe('VaultFunding.problems', () => {
  it('accepts a funded, registered agent', () => {
    expect(VaultFunding.problems(request(), state())).toEqual([]);
  });

  it.each<[string, Partial<VaultFundingState>, string]>([
    [
      'unregistered agent',
      { agentStatus: 'NONE' },
      'not registered on the Registry',
    ],
    ['revoked agent', { agentStatus: 'REVOKED' }, 'revoked'],
    ['agent revoked in the vault', { revokedLocally: true }, 'revoked'],
    [
      'asset not allowed',
      { assetAllowed: false },
      'not allowed by Registry governance',
    ],
    [
      'no FUND_MANAGER_ROLE',
      { hasFundManagerRole: false },
      'FUND_MANAGER_ROLE',
    ],
    ['vault paused', { vaultPaused: true }, 'paused'],
    [
      'too few tokens',
      { tokenBalance: USDC(4) },
      'less than the 5.0 USDC deposit',
    ],
    [
      'deposit cap',
      { depositCap: USDC(10), totalAccounted: USDC(6) },
      'above its 10.0 USDC cap',
    ],
    ['no gas', { gasBalance: 0n }, 'no ETH for gas'],
  ])('refuses: %s', (_name, overrides, message) => {
    expect(
      VaultFunding.problems(request(), state(overrides)).join(' '),
    ).toContain(message);
  });

  it('refuses a deposit above the 100-token guard', () => {
    expect(
      VaultFunding.problems(
        request({ deposit: USDC(100) + 1n }),
        state({ tokenBalance: USDC(1000) }),
      ),
    ).toEqual([expect.stringContaining('above the 100 USDC guard')]);
  });

  it('refuses a request that changes nothing', () => {
    expect(
      VaultFunding.problems(
        request({ deposit: 0n, dailyLimit: null }),
        state(),
      ),
    ).toEqual([expect.stringContaining('Nothing to do')]);
  });

  it('allows a paused agent to be funded (settlement still refuses it)', () => {
    expect(
      VaultFunding.problems(request(), state({ agentStatus: 'PAUSED' })),
    ).toEqual([]);
  });

  it('lets a vault pause or missing role through when only that step is skipped', () => {
    expect(
      VaultFunding.problems(
        request({ deposit: 0n }),
        state({ vaultPaused: true, tokenBalance: 0n }),
      ),
    ).toEqual([]);
    expect(
      VaultFunding.problems(
        request({ dailyLimit: null }),
        state({ hasFundManagerRole: false }),
      ),
    ).toEqual([]);
  });
});

describe('VaultFunding.steps', () => {
  it('approves, deposits and sets the limit from a fresh start', () => {
    expect(VaultFunding.steps(request(), state())).toEqual([
      'approve',
      'deposit',
      'setDailyLimit',
    ]);
  });

  it('skips the approval when the allowance covers the deposit', () => {
    expect(
      VaultFunding.steps(request(), state({ allowance: USDC(5) })),
    ).toEqual(['deposit', 'setDailyLimit']);
  });

  it('skips a daily limit that is already set', () => {
    expect(
      VaultFunding.steps(
        request(),
        state({ allowance: USDC(9), dailyLimit: USDC(5) }),
      ),
    ).toEqual(['deposit']);
  });

  it('only sets the limit when there is no deposit', () => {
    expect(VaultFunding.steps(request({ deposit: 0n }), state())).toEqual([
      'setDailyLimit',
    ]);
  });
});
