import { AgentStatuses } from '../../agents/domain/agent-status';
import { Decisions } from './decision';
import {
  evaluatePolicy,
  providerTrustSnapshot,
  type PolicyEvaluationInput,
} from './evaluate-policy';
import type { PolicyRules } from './policy-rules';
import { ReasonCodes } from './reason-codes';

const now = new Date('2026-11-10T12:00:00.000Z');

const rules = (overrides: Partial<PolicyRules> = {}): PolicyRules => ({
  dailyBudgetBaseUnits: '1000000',
  monthlyBudgetBaseUnits: '5000000',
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
  ...overrides,
});

function baseInput(
  overrides: Partial<PolicyEvaluationInput> = {},
): PolicyEvaluationInput {
  return {
    agentStatus: AgentStatuses.ACTIVE,
    policyVersion: 2,
    policyHash: 'abc123',
    rules: rules(),
    request: {
      amountBaseUnits: '50000',
      asset: 'USDC',
      network: 'eip155:84532',
      providerId: 'prov_1',
      category: 'data',
    },
    trust: providerTrustSnapshot({
      verified: true,
      adminVerified: true,
      ownershipBound: true,
    }),
    risk: {
      isDuplicate: false,
      spentTodayBaseUnits: '0',
      spentMonthBaseUnits: '0',
      requestsInLastHour: 0,
      recentFailedSettlements: 0,
      incidentActive: false,
      materialAmountChange: false,
      materialRecipientChange: false,
    },
    now,
    ...overrides,
  };
}

describe('evaluatePolicy', () => {
  it('returns ALLOW when every rule passes', () => {
    const result = evaluatePolicy(baseInput());
    expect(result).toEqual({
      decision: Decisions.ALLOW,
      reasonCodes: [ReasonCodes.ALLOW_WITHIN_POLICY],
      policyVersion: 2,
      policyHash: 'abc123',
      evaluatedAt: now.toISOString(),
    });
  });

  it('returns REVIEW when amount exceeds approval threshold but not hard limits', () => {
    const result = evaluatePolicy(
      baseInput({
        request: {
          amountBaseUnits: '150000',
          asset: 'USDC',
          network: 'eip155:84532',
          providerId: 'prov_1',
          category: 'data',
        },
      }),
    );
    expect(result.decision).toBe(Decisions.REVIEW);
    expect(result.reasonCodes).toEqual([ReasonCodes.APPROVAL_REQUIRED]);
  });

  it('treats threshold equality as ALLOW', () => {
    const result = evaluatePolicy(
      baseInput({
        request: {
          amountBaseUnits: '100000',
          asset: 'USDC',
          network: 'eip155:84532',
          providerId: 'prov_1',
          category: 'data',
        },
      }),
    );
    expect(result.decision).toBe(Decisions.ALLOW);
  });

  it('blocks inactive agents before softer reviews', () => {
    const result = evaluatePolicy(
      baseInput({
        agentStatus: AgentStatuses.PAUSED,
        request: {
          amountBaseUnits: '150000',
          asset: 'USDC',
          network: 'eip155:84532',
          providerId: 'prov_1',
          category: 'data',
        },
      }),
    );
    expect(result.decision).toBe(Decisions.BLOCK);
    expect(result.reasonCodes).toContain(ReasonCodes.AGENT_INACTIVE);
    expect(result.reasonCodes).not.toContain(ReasonCodes.APPROVAL_REQUIRED);
  });

  it('blocks expired and not-yet-active policies', () => {
    const expired = evaluatePolicy(
      baseInput({
        rules: rules({ expiresAt: '2026-11-01T00:00:00.000Z' }),
      }),
    );
    expect(expired.reasonCodes).toContain(ReasonCodes.POLICY_EXPIRED);

    const future = evaluatePolicy(
      baseInput({
        rules: rules({ activeFrom: '2026-12-01T00:00:00.000Z' }),
      }),
    );
    expect(future.reasonCodes).toContain(ReasonCodes.POLICY_EXPIRED);
  });

  it('blocks disallowed asset, network, and category', () => {
    const result = evaluatePolicy(
      baseInput({
        request: {
          amountBaseUnits: '1000',
          asset: 'ETH',
          network: 'eip155:1',
          providerId: 'prov_1',
          category: 'compute',
        },
      }),
    );
    expect(result.decision).toBe(Decisions.BLOCK);
    expect(result.reasonCodes).toEqual(
      expect.arrayContaining([
        ReasonCodes.ASSET_NOT_ALLOWED,
        ReasonCodes.NETWORK_NOT_ALLOWED,
        ReasonCodes.CATEGORY_NOT_ALLOWED,
      ]),
    );
  });

  it('blocks denylisted providers and missing allowlist members', () => {
    const denied = evaluatePolicy(
      baseInput({
        rules: rules({ providerDenylist: ['prov_bad'] }),
        request: {
          amountBaseUnits: '1000',
          asset: 'USDC',
          network: 'eip155:84532',
          providerId: 'prov_bad',
          category: 'data',
        },
      }),
    );
    expect(denied.reasonCodes).toContain(ReasonCodes.PROVIDER_BLOCKED);

    const missingAllow = evaluatePolicy(
      baseInput({
        rules: rules({ providerAllowlist: ['prov_ok'] }),
        request: {
          amountBaseUnits: '1000',
          asset: 'USDC',
          network: 'eip155:84532',
          providerId: 'prov_other',
          category: 'data',
        },
      }),
    );
    expect(missingAllow.reasonCodes).toContain(ReasonCodes.PROVIDER_BLOCKED);
  });

  it('blocks unverified providers', () => {
    const result = evaluatePolicy(
      baseInput({ trust: providerTrustSnapshot({ verified: false }) }),
    );
    expect(result.reasonCodes).toContain(ReasonCodes.PROVIDER_NOT_VERIFIED);
  });

  it('blocks per-transaction, daily, and monthly overspend', () => {
    const perTx = evaluatePolicy(
      baseInput({
        request: {
          amountBaseUnits: '250001',
          asset: 'USDC',
          network: 'eip155:84532',
          providerId: 'prov_1',
          category: 'data',
        },
      }),
    );
    expect(perTx.reasonCodes).toContain(ReasonCodes.PER_TX_LIMIT_EXCEEDED);

    const daily = evaluatePolicy(
      baseInput({
        risk: {
          isDuplicate: false,
          spentTodayBaseUnits: '900000',
          spentMonthBaseUnits: '0',
          requestsInLastHour: 0,
          recentFailedSettlements: 0,
          incidentActive: false,
          materialAmountChange: false,
          materialRecipientChange: false,
        },
        request: {
          amountBaseUnits: '200000',
          asset: 'USDC',
          network: 'eip155:84532',
          providerId: 'prov_1',
          category: 'data',
        },
      }),
    );
    expect(daily.reasonCodes).toContain(ReasonCodes.DAILY_BUDGET_EXCEEDED);

    const monthly = evaluatePolicy(
      baseInput({
        risk: {
          isDuplicate: false,
          spentTodayBaseUnits: '0',
          spentMonthBaseUnits: '4900000',
          requestsInLastHour: 0,
          recentFailedSettlements: 0,
          incidentActive: false,
          materialAmountChange: false,
          materialRecipientChange: false,
        },
        request: {
          amountBaseUnits: '200000',
          asset: 'USDC',
          network: 'eip155:84532',
          providerId: 'prov_1',
          category: 'data',
        },
        rules: rules({
          perTransactionMaxBaseUnits: '500000',
          approvalThresholdBaseUnits: '500000',
        }),
      }),
    );
    expect(monthly.reasonCodes).toContain(ReasonCodes.MONTHLY_BUDGET_EXCEEDED);
  });

  it('blocks velocity and duplicate requests', () => {
    const velocity = evaluatePolicy(
      baseInput({
        risk: {
          isDuplicate: false,
          spentTodayBaseUnits: '0',
          spentMonthBaseUnits: '0',
          requestsInLastHour: 20,
          recentFailedSettlements: 0,
          incidentActive: false,
          materialAmountChange: false,
          materialRecipientChange: false,
        },
      }),
    );
    expect(velocity.reasonCodes).toContain(ReasonCodes.VELOCITY_LIMIT_EXCEEDED);

    const duplicate = evaluatePolicy(
      baseInput({
        risk: {
          isDuplicate: true,
          spentTodayBaseUnits: '0',
          spentMonthBaseUnits: '0',
          requestsInLastHour: 0,
          recentFailedSettlements: 0,
          incidentActive: false,
          materialAmountChange: false,
          materialRecipientChange: false,
        },
      }),
    );
    expect(duplicate.reasonCodes).toContain(ReasonCodes.DUPLICATE_REQUEST);
  });

  it('reviews material amount change and blocks material recipient change', () => {
    const amount = evaluatePolicy(
      baseInput({
        risk: {
          isDuplicate: false,
          spentTodayBaseUnits: '0',
          spentMonthBaseUnits: '0',
          requestsInLastHour: 0,
          recentFailedSettlements: 0,
          incidentActive: false,
          materialAmountChange: true,
          materialRecipientChange: false,
        },
      }),
    );
    expect(amount.decision).toBe(Decisions.REVIEW);
    expect(amount.reasonCodes).toContain(ReasonCodes.MATERIAL_AMOUNT_CHANGE);

    const recipient = evaluatePolicy(
      baseInput({
        risk: {
          isDuplicate: false,
          spentTodayBaseUnits: '0',
          spentMonthBaseUnits: '0',
          requestsInLastHour: 0,
          recentFailedSettlements: 0,
          incidentActive: false,
          materialAmountChange: true,
          materialRecipientChange: true,
        },
      }),
    );
    expect(recipient.decision).toBe(Decisions.BLOCK);
    expect(recipient.reasonCodes).toContain(
      ReasonCodes.MATERIAL_RECIPIENT_CHANGE,
    );
    expect(recipient.reasonCodes).not.toContain(
      ReasonCodes.MATERIAL_AMOUNT_CHANGE,
    );
  });

  it('blocks repeated failures and active incidents', () => {
    const failures = evaluatePolicy(
      baseInput({
        risk: {
          isDuplicate: false,
          spentTodayBaseUnits: '0',
          spentMonthBaseUnits: '0',
          requestsInLastHour: 0,
          recentFailedSettlements: 3,
          incidentActive: false,
          materialAmountChange: false,
          materialRecipientChange: false,
        },
      }),
    );
    expect(failures.reasonCodes).toContain(ReasonCodes.REPEATED_FAILURES);

    const incident = evaluatePolicy(
      baseInput({
        risk: {
          isDuplicate: false,
          spentTodayBaseUnits: '0',
          spentMonthBaseUnits: '0',
          requestsInLastHour: 0,
          recentFailedSettlements: 0,
          incidentActive: true,
          materialAmountChange: false,
          materialRecipientChange: false,
        },
      }),
    );
    expect(incident.reasonCodes).toContain(ReasonCodes.INCIDENT_ACTIVE);
  });

  it('never promotes REVIEW when any BLOCK reason exists', () => {
    const result = evaluatePolicy(
      baseInput({
        trust: providerTrustSnapshot({ verified: false }),
        request: {
          amountBaseUnits: '150000',
          asset: 'USDC',
          network: 'eip155:84532',
          providerId: 'prov_1',
          category: 'data',
        },
      }),
    );
    expect(result.decision).toBe(Decisions.BLOCK);
    expect(result.reasonCodes).toContain(ReasonCodes.PROVIDER_NOT_VERIFIED);
    expect(result.reasonCodes).not.toContain(ReasonCodes.APPROVAL_REQUIRED);
  });
});
