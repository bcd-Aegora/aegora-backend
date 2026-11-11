import { canonicalPolicyHash } from './canonical-policy-hash';
import type { PolicyRules } from './policy-rules';

const baseRules: PolicyRules = {
  dailyBudgetBaseUnits: '1000000',
  monthlyBudgetBaseUnits: null,
  perTransactionMaxBaseUnits: '250000',
  approvalThresholdBaseUnits: '100000',
  allowedAssets: ['USDC'],
  allowedNetworks: ['eip155:84532'],
  providerAllowlist: [],
  providerDenylist: [],
  allowedCategories: ['data'],
  velocityLimitPerHour: 20,
  activeFrom: null,
  expiresAt: null,
};

describe('canonicalPolicyHash', () => {
  it('is stable across object key insertion order', () => {
    const left = canonicalPolicyHash(baseRules);
    const right = canonicalPolicyHash({
      velocityLimitPerHour: 20,
      allowedNetworks: ['eip155:84532'],
      allowedAssets: ['USDC'],
      dailyBudgetBaseUnits: '1000000',
      monthlyBudgetBaseUnits: null,
      perTransactionMaxBaseUnits: '250000',
      approvalThresholdBaseUnits: '100000',
      providerAllowlist: [],
      providerDenylist: [],
      allowedCategories: ['data'],
      activeFrom: null,
      expiresAt: null,
    });

    expect(left).toBe(right);
    expect(left).toMatch(/^[a-f0-9]{64}$/);
  });

  it('changes when a rule changes', () => {
    const left = canonicalPolicyHash(baseRules);
    const right = canonicalPolicyHash({
      ...baseRules,
      perTransactionMaxBaseUnits: '250001',
    });
    expect(left).not.toBe(right);
  });
});
