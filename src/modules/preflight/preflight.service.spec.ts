import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';
import { InMemoryApprovalRepository } from '../approvals/infrastructure/in-memory-approval.repository';
import { AgentsService } from '../agents/agents.service';
import { InMemoryAgentRepository } from '../agents/infrastructure/in-memory-agent.repository';
import { InMemoryWorkspaceAccess } from '../identity/in-memory-workspace-access';
import { Decisions } from '../policies/domain/decision';
import type { ProviderTrustSnapshot } from '../policies/domain/evaluate-policy';
import type { RiskSnapshot } from '../policies/domain/evaluate-policy';
import { ReasonCodes } from '../policies/domain/reason-codes';
import { InMemoryPolicyRepository } from '../policies/infrastructure/in-memory-policy.repository';
import { PoliciesService } from '../policies/policies.service';
import { InMemoryPreflightDecisionRepository } from './infrastructure/in-memory-preflight-decision.repository';
import type { RiskLookup, RiskPort } from './ports/risk.port';
import type { TrustPort } from './ports/trust.port';
import { PreflightService } from './preflight.service';

class ControllableTrust implements TrustPort {
  verified = true;
  /** Artificial latency so concurrent runs both miss the initial idempotency find. */
  delayMs = 0;
  async getProviderTrust(_lookup: {
    workspaceId: string;
    providerId: string;
  }): Promise<ProviderTrustSnapshot> {
    if (this.delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, this.delayMs));
    }
    return { verified: this.verified };
  }
}

class ControllableRisk implements RiskPort {
  snapshot: RiskSnapshot = {
    isDuplicate: false,
    spentTodayBaseUnits: '0',
    spentMonthBaseUnits: '0',
    requestsInLastHour: 0,
    recentFailedSettlements: 0,
    incidentActive: false,
    materialAmountChange: false,
    materialRecipientChange: false,
  };
  delayMs = 0;
  async getRiskSnapshot(_lookup: RiskLookup): Promise<RiskSnapshot> {
    if (this.delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, this.delayMs));
    }
    return this.snapshot;
  }
}

const policyRules = {
  dailyBudgetBaseUnits: '1000000',
  monthlyBudgetBaseUnits: null as string | null,
  perTransactionMaxBaseUnits: '250000',
  approvalThresholdBaseUnits: '100000',
  allowedAssets: ['USDC'],
  allowedNetworks: ['eip155:84532'],
  providerAllowlist: [] as string[],
  providerDenylist: [] as string[],
  allowedCategories: ['data'],
  velocityLimitPerHour: 20 as number | null,
  activeFrom: null as string | null,
  expiresAt: null as string | null,
};

describe('PreflightService', () => {
  const workspaceId = 'ws_1';
  const userSubject = 'user-1';
  const now = new Date('2026-11-10T12:00:00.000Z');

  let agents: InMemoryAgentRepository;
  let policies: InMemoryPolicyRepository;
  let decisions: InMemoryPreflightDecisionRepository;
  let trust: ControllableTrust;
  let risk: ControllableRisk;
  let service: PreflightService;
  let agentId: string;

  beforeEach(async () => {
    agents = new InMemoryAgentRepository();
    policies = new InMemoryPolicyRepository();
    decisions = new InMemoryPreflightDecisionRepository();
    trust = new ControllableTrust();
    risk = new ControllableRisk();
    const workspaceAccess = new InMemoryWorkspaceAccess();
    workspaceAccess.seed({ workspaceId, userSubject, role: 'OWNER' });
    const agentsService = new AgentsService(agents, workspaceAccess);
    const policiesService = new PoliciesService(
      policies,
      agentsService,
      workspaceAccess,
    );
    service = new PreflightService(
      agentsService,
      policiesService,
      decisions,
      trust,
      risk,
      workspaceAccess,
    );

    const agent = await agentsService.create({
      workspaceId,
      userSubject,
      name: 'ResearchBot',
    });
    agentId = agent.id;
    await policiesService.createVersion({
      workspaceId,
      userSubject,
      agentId,
      rules: policyRules,
    });
  });

  it('returns ALLOW and persists policy version evidence', async () => {
    const result = await service.run({
      workspaceId,
      userSubject,
      agentId,
      idempotencyKey: 'idem-allow-001',
      amountBaseUnits: '50000',
      asset: 'USDC',
      network: 'eip155:84532',
      providerId: 'prov_1',
      category: 'data',
      correlationId: 'cor_1',
      now,
    });

    expect(result.decision).toBe(Decisions.ALLOW);
    expect(result.reasonCodes).toEqual([ReasonCodes.ALLOW_WITHIN_POLICY]);
    expect(result.policyVersion).toBe(1);
    expect(result.correlationId).toBe('cor_1');
    expect(result.approvalId).toBeNull();
  });

  it('returns REVIEW above approval threshold with an approvalId', async () => {
    const result = await service.run({
      workspaceId,
      userSubject,
      agentId,
      idempotencyKey: 'idem-review-001',
      amountBaseUnits: '150000',
      asset: 'USDC',
      network: 'eip155:84532',
      providerId: 'prov_1',
      category: 'data',
      now,
    });
    expect(result.decision).toBe(Decisions.REVIEW);
    expect(result.reasonCodes).toEqual([ReasonCodes.APPROVAL_REQUIRED]);
    expect(result.approvalId).toEqual(expect.any(String));
  });

  it('returns the same decision id for identical idempotent retries', async () => {
    const first = await service.run({
      workspaceId,
      userSubject,
      agentId,
      idempotencyKey: 'idem-retry-001',
      amountBaseUnits: '50000',
      asset: 'USDC',
      network: 'eip155:84532',
      providerId: 'prov_1',
      category: 'data',
      now,
    });
    const second = await service.run({
      workspaceId,
      userSubject,
      agentId,
      idempotencyKey: 'idem-retry-001',
      amountBaseUnits: '50000',
      asset: 'USDC',
      network: 'eip155:84532',
      providerId: 'prov_1',
      category: 'data',
      now,
    });
    expect(second).toEqual(first);
  });

  it('rejects idempotency key reuse with a different body', async () => {
    await service.run({
      workspaceId,
      userSubject,
      agentId,
      idempotencyKey: 'idem-conflict-001',
      amountBaseUnits: '50000',
      asset: 'USDC',
      network: 'eip155:84532',
      providerId: 'prov_1',
      category: 'data',
      now,
    });

    await expect(
      service.run({
        workspaceId,
        userSubject,
        agentId,
        idempotencyKey: 'idem-conflict-001',
        amountBaseUnits: '60000',
        asset: 'USDC',
        network: 'eip155:84532',
        providerId: 'prov_1',
        category: 'data',
        now,
      }),
    ).rejects.toMatchObject({
      code: ErrorCodes.IDEMPOTENCY_KEY_REUSE,
    } satisfies Partial<AppError>);
  });

  it('blocks when trust says provider is unverified', async () => {
    trust.verified = false;
    const result = await service.run({
      workspaceId,
      userSubject,
      agentId,
      idempotencyKey: 'idem-block-001',
      amountBaseUnits: '50000',
      asset: 'USDC',
      network: 'eip155:84532',
      providerId: 'prov_1',
      category: 'data',
      now,
    });
    expect(result.decision).toBe(Decisions.BLOCK);
    expect(result.reasonCodes).toContain(ReasonCodes.PROVIDER_NOT_VERIFIED);
  });

  it('blocks duplicate/replay when risk reports the fingerprint was seen', async () => {
    risk.snapshot = {
      isDuplicate: true,
      spentTodayBaseUnits: '0',
      spentMonthBaseUnits: '0',
      requestsInLastHour: 0,
      recentFailedSettlements: 0,
      incidentActive: false,
      materialAmountChange: false,
      materialRecipientChange: false,
    };
    const result = await service.run({
      workspaceId,
      userSubject,
      agentId,
      idempotencyKey: 'idem-dup-001',
      amountBaseUnits: '1000',
      asset: 'USDC',
      network: 'eip155:84532',
      providerId: 'prov_1',
      category: 'data',
      now,
    });
    expect(result.decision).toBe(Decisions.BLOCK);
    expect(result.reasonCodes).toContain(ReasonCodes.DUPLICATE_REQUEST);
  });

  it('blocks when velocity window is already at the policy limit', async () => {
    risk.snapshot = {
      isDuplicate: false,
      spentTodayBaseUnits: '0',
      spentMonthBaseUnits: '0',
      requestsInLastHour: 20,
      recentFailedSettlements: 0,
      incidentActive: false,
      materialAmountChange: false,
      materialRecipientChange: false,
    };
    const result = await service.run({
      workspaceId,
      userSubject,
      agentId,
      idempotencyKey: 'idem-velocity-001',
      amountBaseUnits: '1000',
      asset: 'USDC',
      network: 'eip155:84532',
      providerId: 'prov_1',
      category: 'data',
      now,
    });
    expect(result.decision).toBe(Decisions.BLOCK);
    expect(result.reasonCodes).toContain(ReasonCodes.VELOCITY_LIMIT_EXCEEDED);
  });

  it('fails closed when the agent has no active policy', async () => {
    const workspaceAccess = new InMemoryWorkspaceAccess();
    workspaceAccess.seed({ workspaceId, userSubject, role: 'OWNER' });
    const agentsService = new AgentsService(agents, workspaceAccess);
    const policiesService = new PoliciesService(
      policies,
      agentsService,
      workspaceAccess,
    );
    const localService = new PreflightService(
      agentsService,
      policiesService,
      decisions,
      trust,
      risk,
      workspaceAccess,
    );
    const orphan = await agentsService.create({
      workspaceId,
      userSubject,
      name: 'NoPolicyBot',
    });

    await expect(
      localService.run({
        workspaceId,
        userSubject,
        agentId: orphan.id,
        idempotencyKey: 'idem-nopolicy-001',
        amountBaseUnits: '1000',
        asset: 'USDC',
        network: 'eip155:84532',
        providerId: 'prov_1',
        category: 'data',
        now,
      }),
    ).rejects.toMatchObject({
      code: ErrorCodes.POLICY_NOT_FOUND,
    } satisfies Partial<AppError>);
  });

  it('denies REVIEWER preflight runs', async () => {
    const workspaceAccess = new InMemoryWorkspaceAccess();
    workspaceAccess.seed({ workspaceId, userSubject, role: 'OWNER' });
    workspaceAccess.seed({
      workspaceId,
      userSubject: 'reviewer-1',
      role: 'REVIEWER',
    });
    const agentsService = new AgentsService(agents, workspaceAccess);
    const policiesService = new PoliciesService(
      policies,
      agentsService,
      workspaceAccess,
    );
    const localService = new PreflightService(
      agentsService,
      policiesService,
      decisions,
      trust,
      risk,
      workspaceAccess,
    );

    await expect(
      localService.run({
        workspaceId,
        userSubject: 'reviewer-1',
        agentId,
        idempotencyKey: 'idem-reviewer-denied',
        amountBaseUnits: '50000',
        asset: 'USDC',
        network: 'eip155:84532',
        providerId: 'prov_1',
        category: 'data',
        now,
      }),
    ).rejects.toMatchObject({
      code: ErrorCodes.WORKSPACE_ROLE_DENIED,
    } satisfies Partial<AppError>);
  });

  it('collapses concurrent identical ALLOW preflights to one decision', async () => {
    trust.delayMs = 25;
    risk.delayMs = 25;
    const command = {
      workspaceId,
      userSubject,
      agentId,
      idempotencyKey: 'idem-concurrent-allow',
      amountBaseUnits: '50000',
      asset: 'USDC',
      network: 'eip155:84532',
      providerId: 'prov_1',
      category: 'data',
      now,
    };

    const [first, second] = await Promise.all([
      service.run(command),
      service.run(command),
    ]);

    expect(first.decision).toBe(Decisions.ALLOW);
    expect(second.requestId).toBe(first.requestId);
    expect(second.decisionId).toBe(first.decisionId);
  });

  it('creates only one approval for concurrent identical REVIEW preflights', async () => {
    const approvals = new InMemoryApprovalRepository();
    const concurrentDecisions = new InMemoryPreflightDecisionRepository(
      approvals,
    );
    const workspaceAccess = new InMemoryWorkspaceAccess();
    workspaceAccess.seed({ workspaceId, userSubject, role: 'OWNER' });
    const agentsService = new AgentsService(agents, workspaceAccess);
    const policiesService = new PoliciesService(
      policies,
      agentsService,
      workspaceAccess,
    );
    const slowTrust = new ControllableTrust();
    const slowRisk = new ControllableRisk();
    slowTrust.delayMs = 25;
    slowRisk.delayMs = 25;
    const concurrentService = new PreflightService(
      agentsService,
      policiesService,
      concurrentDecisions,
      slowTrust,
      slowRisk,
      workspaceAccess,
    );

    const command = {
      workspaceId,
      userSubject,
      agentId,
      idempotencyKey: 'idem-concurrent-review',
      amountBaseUnits: '150000',
      asset: 'USDC',
      network: 'eip155:84532',
      providerId: 'prov_1',
      category: 'data',
      now,
    };

    const [first, second] = await Promise.all([
      concurrentService.run(command),
      concurrentService.run(command),
    ]);

    expect(first.decision).toBe(Decisions.REVIEW);
    expect(second.decisionId).toBe(first.decisionId);
    expect(second.approvalId).toBe(first.approvalId);
    expect(first.approvalId).toEqual(expect.any(String));
    const pending = await approvals.listByWorkspace(workspaceId, 'PENDING');
    expect(pending).toHaveLength(1);
    expect(pending[0]?.id).toBe(first.approvalId);
  });
});
