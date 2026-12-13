import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { providerTrustSnapshot } from '../../src/modules/policies/domain/evaluate-policy';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { AgentsService } from '../../src/modules/agents/agents.service';
import { PrismaAgentRepository } from '../../src/modules/agents/infrastructure/prisma-agent.repository';
import { PrismaApprovalRepository } from '../../src/modules/approvals/infrastructure/prisma-approval.repository';
import { RecordingChainSyncAdapter } from '../../src/modules/chain-sync/infrastructure/recording-chain-sync.adapter';
import { InMemoryWorkspaceAccess } from '../../src/modules/identity/in-memory-workspace-access';
import { PrismaPolicyRepository } from '../../src/modules/policies/infrastructure/prisma-policy.repository';
import { PoliciesService } from '../../src/modules/policies/policies.service';
import { PrismaPreflightDecisionRepository } from '../../src/modules/preflight/infrastructure/prisma-preflight-decision.repository';
import { PrismaRiskAdapter } from '../../src/modules/preflight/infrastructure/prisma-risk.adapter';
import { PreflightService } from '../../src/modules/preflight/preflight.service';
import { PrismaBudgetAdapter } from '../../src/modules/risk/infrastructure/prisma-budget.adapter';
import { testDatabaseUrl } from './test-database';

const workspaceId = `ws_db_${randomUUID()}`;
const userSubject = 'user-1';
const MINUTE = 60_000;

// Real database round trips; the 5s default is tight on a busy machine.
jest.setTimeout(30_000);

describe('Releasing budget that can no longer be spent (database)', () => {
  let prisma: PrismaService;
  let policies: PoliciesService;
  let agents: AgentsService;
  let preflight: PreflightService;
  let approvals: PrismaApprovalRepository;
  let budget: PrismaBudgetAdapter;

  beforeAll(async () => {
    const url = testDatabaseUrl();
    prisma = new PrismaService({
      get: () => url,
    } as unknown as ConfigService);
    const access = new InMemoryWorkspaceAccess();
    access.seed({ workspaceId, userSubject, role: 'OWNER' });
    agents = new AgentsService(
      new PrismaAgentRepository(prisma),
      access,
      new RecordingChainSyncAdapter(),
    );
    policies = new PoliciesService(
      new PrismaPolicyRepository(prisma),
      agents,
      access,
      new RecordingChainSyncAdapter(),
    );
    approvals = new PrismaApprovalRepository(prisma);
    budget = new PrismaBudgetAdapter(prisma);
    preflight = new PreflightService(
      agents,
      policies,
      new PrismaPreflightDecisionRepository(prisma),
      {
        getProviderTrust: () =>
          Promise.resolve(providerTrustSnapshot({ verified: true })),
      },
      new PrismaRiskAdapter(prisma),
      access,
      budget,
    );
    await prisma.workspace.create({
      data: { id: workspaceId, name: 'Budget release' },
    });
  });

  afterAll(async () => {
    await prisma.transaction.deleteMany({ where: { workspaceId } });
    await prisma.approvalRequest.deleteMany({ where: { workspaceId } });
    await prisma.paymentRequest.deleteMany({ where: { workspaceId } });
    await prisma.budgetHold.deleteMany({ where: { workspaceId } });
    await prisma.workspace.delete({ where: { id: workspaceId } });
    await prisma.$disconnect();
  });

  /** A daily budget with room for one payment of 1000, not two. */
  function rules(approvalThresholdBaseUnits: string) {
    return {
      dailyBudgetBaseUnits: '1500',
      monthlyBudgetBaseUnits: null,
      perTransactionMaxBaseUnits: '250000',
      approvalThresholdBaseUnits,
      allowedAssets: ['USDC'],
      allowedNetworks: ['eip155:84532'],
      providerAllowlist: [],
      providerDenylist: [],
      allowedCategories: [],
      velocityLimitPerHour: null,
      activeFrom: null,
      expiresAt: null,
    };
  }

  function publishPolicy(agentId: string, approvalThreshold = '100000') {
    return policies.createVersion({
      workspaceId,
      userSubject,
      agentId,
      rules: rules(approvalThreshold),
    });
  }

  async function newAgent(approvalThreshold?: string) {
    const agent = await agents.create({
      workspaceId,
      userSubject,
      name: 'bot',
    });
    await publishPolicy(agent.id, approvalThreshold);
    return agent.id;
  }

  function run(agentId: string, idempotencyKey: string = randomUUID()) {
    return preflight.run({
      workspaceId,
      userSubject,
      agentId,
      idempotencyKey,
      amountBaseUnits: '1000',
      asset: 'USDC',
      network: 'eip155:84532',
      providerId: 'prov_1',
      orderId: `order-${idempotencyKey}`,
    });
  }

  const minutesAgo = (minutes: number) =>
    new Date(Date.now() - minutes * MINUTE);

  function age(paymentRequestId: string, minutes: number) {
    return prisma.policyDecision.update({
      where: { paymentRequestId },
      data: { evaluatedAt: minutesAgo(minutes) },
    });
  }

  const holdStatus = async (paymentRequestId: string) =>
    (
      await prisma.budgetHold.findUniqueOrThrow({
        where: { paymentRequestId },
      })
    ).status;

  const overBudget = {
    decision: 'BLOCK',
    reasonCodes: ['DAILY_BUDGET_EXCEEDED'],
  };

  it('keeps the budget of an ALLOW that can still be settled', async () => {
    const agentId = await newAgent();
    const first = await run(agentId);
    await age(first.requestId, 10);

    await expect(run(agentId)).resolves.toMatchObject(overBudget);
    await expect(holdStatus(first.requestId)).resolves.toBe('OPEN');
  });

  it('frees the budget of an ALLOW that is too old to settle', async () => {
    const agentId = await newAgent();
    const first = await run(agentId);
    await age(first.requestId, 20);

    await expect(run(agentId)).resolves.toMatchObject({ decision: 'ALLOW' });
    await expect(holdStatus(first.requestId)).resolves.toBe('RELEASED');
  });

  it('frees the budget of a request made under a replaced policy', async () => {
    const agentId = await newAgent();
    const first = await run(agentId);
    await publishPolicy(agentId);

    await expect(run(agentId)).resolves.toMatchObject({ decision: 'ALLOW' });
    await expect(holdStatus(first.requestId)).resolves.toBe('RELEASED');
  });

  it('keeps the budget while an approved review can be settled, then frees it', async () => {
    const agentId = await newAgent('500');
    const first = await run(agentId);
    await approvals.decide({
      id: first.approvalId!,
      status: 'APPROVED',
      decidedBySubject: userSubject,
      decidedAt: minutesAgo(30),
      decisionNote: null,
    });
    await age(first.requestId, 90);

    await expect(run(agentId)).resolves.toMatchObject(overBudget);

    await prisma.approvalRequest.update({
      where: { id: first.approvalId! },
      data: { decidedAt: minutesAgo(70) },
    });

    await expect(run(agentId)).resolves.toMatchObject({ decision: 'REVIEW' });
    await expect(holdStatus(first.requestId)).resolves.toBe('RELEASED');
  });

  it.each(['CREATED', 'SUBMITTED', 'UNCERTAIN'] as const)(
    'keeps the budget of an old request whose payment is %s',
    async (status) => {
      const agentId = await newAgent();
      const first = await run(agentId);
      await age(first.requestId, 20);
      await prisma.transaction.create({
        data: {
          workspaceId,
          agentId,
          paymentRequestId: first.requestId,
          amountBaseUnits: '1000',
          asset: 'USDC',
          network: 'eip155:84532',
          providerId: 'prov_1',
          createdBySubject: userSubject,
          status,
        },
      });

      await expect(run(agentId)).resolves.toMatchObject(overBudget);
      await expect(holdStatus(first.requestId)).resolves.toBe('OPEN');
    },
  );

  it('keeps a reservation made under a newer policy than the caller read', async () => {
    const agentId = await newAgent();
    await publishPolicy(agentId);
    const newer = await run(agentId);

    await budget.releaseUnspendable({
      workspaceId,
      agentId,
      activePolicyVersion: 1,
      now: new Date(),
    });

    await expect(holdStatus(newer.requestId)).resolves.toBe('OPEN');
  });

  it('keeps a reservation that a settlement has just claimed', async () => {
    const agentId = await newAgent();
    const first = await run(agentId);
    await expect(
      budget.claimForSettlement(first.requestId, new Date()),
    ).resolves.toBe(true);
    await publishPolicy(agentId);

    await expect(run(agentId)).resolves.toMatchObject(overBudget);
    await expect(holdStatus(first.requestId)).resolves.toBe('OPEN');
  });

  it('frees a claimed reservation once the claim is old and nothing was paid', async () => {
    const agentId = await newAgent();
    const first = await run(agentId);
    await budget.claimForSettlement(first.requestId, minutesAgo(20));
    await age(first.requestId, 20);

    await expect(run(agentId)).resolves.toMatchObject({ decision: 'ALLOW' });
    await expect(holdStatus(first.requestId)).resolves.toBe('RELEASED');
  });

  it('refuses a settlement claim on a released reservation', async () => {
    const agentId = await newAgent();
    const first = await run(agentId);
    await budget.release(first.requestId);

    await expect(
      budget.claimForSettlement(first.requestId, new Date()),
    ).resolves.toBe(false);
  });

  it('admits a retry whose first preflight reserved but never stored the request', async () => {
    const agentId = await newAgent();
    const idempotencyKey = randomUUID();
    await budget.tryReserve({
      workspaceId,
      agentId,
      idempotencyKey,
      amountBaseUnits: '1000',
      dailyBudgetBaseUnits: '1500',
      repeat: {
        providerId: 'prov_1',
        orderId: 'order-unstored',
        requestFingerprint: 'fp_unstored',
      },
      activePolicyVersion: 1,
      velocityLimitPerHour: null,
      now: minutesAgo(20),
    });

    const retry = await run(agentId, idempotencyKey);

    expect(retry.decision).toBe('ALLOW');
    await expect(holdStatus(retry.requestId)).resolves.toBe('OPEN');
  });
});
