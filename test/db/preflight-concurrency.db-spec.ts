import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { providerTrustSnapshot } from '../../src/modules/policies/domain/evaluate-policy';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { AgentsService } from '../../src/modules/agents/agents.service';
import { PrismaAgentRepository } from '../../src/modules/agents/infrastructure/prisma-agent.repository';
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
const parallel = 5;

// Real database round trips; the 5s default is tight on a busy machine.
jest.setTimeout(30_000);

describe('Preflight under concurrency (database)', () => {
  let prisma: PrismaService;
  let policies: PoliciesService;
  let agents: AgentsService;
  let preflight: PreflightService;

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
      new PrismaBudgetAdapter(prisma),
    );
    await prisma.workspace.create({
      data: { id: workspaceId, name: 'Concurrency' },
    });
    // Open the pool up front, so the parallel tests really run in parallel.
    await Promise.all(
      Array.from(
        { length: parallel },
        () => prisma.$queryRaw`SELECT pg_sleep(0.05)::text`,
      ),
    );
  });

  afterAll(async () => {
    await prisma.approvalRequest.deleteMany({ where: { workspaceId } });
    await prisma.paymentRequest.deleteMany({ where: { workspaceId } });
    await prisma.budgetHold.deleteMany({ where: { workspaceId } });
    await prisma.workspace.delete({ where: { id: workspaceId } });
    await prisma.$disconnect();
  });

  async function newAgent(velocityLimitPerHour: number | null) {
    const agent = await agents.create({
      workspaceId,
      userSubject,
      name: 'bot',
    });
    await policies.createVersion({
      workspaceId,
      userSubject,
      agentId: agent.id,
      rules: {
        dailyBudgetBaseUnits: '1000000',
        monthlyBudgetBaseUnits: null,
        perTransactionMaxBaseUnits: '250000',
        approvalThresholdBaseUnits: '100000',
        allowedAssets: ['USDC'],
        allowedNetworks: ['eip155:84532'],
        providerAllowlist: [],
        providerDenylist: [],
        allowedCategories: [],
        velocityLimitPerHour,
        activeFrom: null,
        expiresAt: null,
      },
    });
    return agent.id;
  }

  function run(
    agentId: string,
    amountBaseUnits: string,
    orderId?: string,
    idempotencyKey: string = randomUUID(),
  ) {
    return preflight.run({
      workspaceId,
      userSubject,
      agentId,
      idempotencyKey,
      amountBaseUnits,
      asset: 'USDC',
      network: 'eip155:84532',
      providerId: 'prov_1',
      orderId,
    });
  }

  const count = <T>(items: T[], match: (item: T) => boolean) =>
    items.filter(match).length;

  it('admits only as many simultaneous requests as the velocity limit', async () => {
    const agentId = await newAgent(2);

    const results = await Promise.all(
      Array.from({ length: parallel }, (_, i) => run(agentId, `${1000 + i}`)),
    );

    expect(count(results, (r) => r.decision === 'ALLOW')).toBe(2);
    expect(
      count(results, (r) => r.reasonCodes.includes('VELOCITY_LIMIT_EXCEEDED')),
    ).toBe(parallel - 2);
  });

  it('admits one of several simultaneous requests for the same order', async () => {
    const agentId = await newAgent(null);

    const results = await Promise.all(
      Array.from({ length: parallel }, () => run(agentId, '1000', 'order-1')),
    );

    expect(count(results, (r) => r.decision === 'ALLOW')).toBe(1);
    expect(
      count(results, (r) => r.reasonCodes.includes('DUPLICATE_REQUEST')),
    ).toBe(parallel - 1);
  });

  it('admits simultaneous requests for different orders', async () => {
    const agentId = await newAgent(null);

    const results = await Promise.all(
      Array.from({ length: parallel }, (_, i) =>
        run(agentId, '1000', `order-${i}`),
      ),
    );

    expect(count(results, (r) => r.decision === 'ALLOW')).toBe(parallel);
  });

  it('reserves one amount when an idempotency key is reused in parallel', async () => {
    const agentId = await newAgent(null);
    const idempotencyKey = randomUUID();

    const results = await Promise.allSettled(
      Array.from({ length: parallel }, (_, i) =>
        run(agentId, `${1000 + i}`, undefined, idempotencyKey),
      ),
    );

    expect(count(results, (r) => r.status === 'fulfilled')).toBe(1);
    for (const result of results) {
      if (result.status === 'rejected') {
        expect(result.reason).toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSE' });
      }
    }
    const stored = await prisma.paymentRequest.findFirstOrThrow({
      where: { workspaceId, agentId, idempotencyKey },
    });
    const hold = await prisma.budgetHold.findFirstOrThrow({
      where: { workspaceId, agentId, idempotencyKey },
    });
    expect(hold.amountBaseUnits).toBe(stored.amountBaseUnits);
    expect(hold.paymentRequestId).toBe(stored.id);
  });

  it('keeps blocking a paid order, and frees a failed one', async () => {
    const agentId = await newAgent(null);
    const paid = await run(agentId, '1000', 'order-paid');
    const failed = await run(agentId, '1000', 'order-failed');
    const longAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    for (const [requestId, status] of [
      [paid.requestId, 'SETTLED'],
      [failed.requestId, 'FAILED'],
    ] as const) {
      await prisma.policyDecision.update({
        where: { paymentRequestId: requestId },
        data: { evaluatedAt: longAgo },
      });
      await prisma.transaction.create({
        data: {
          workspaceId,
          agentId,
          paymentRequestId: requestId,
          amountBaseUnits: '1000',
          asset: 'USDC',
          network: 'eip155:84532',
          providerId: 'prov_1',
          createdBySubject: userSubject,
          status,
        },
      });
    }

    await expect(run(agentId, '1000', 'order-paid')).resolves.toMatchObject({
      reasonCodes: ['DUPLICATE_REQUEST'],
    });
    await expect(run(agentId, '1000', 'order-failed')).resolves.toMatchObject({
      decision: 'ALLOW',
    });
    await prisma.transaction.deleteMany({ where: { workspaceId } });
  });
});
