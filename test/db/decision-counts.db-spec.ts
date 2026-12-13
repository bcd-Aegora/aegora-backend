import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { providerTrustSnapshot } from '../../src/modules/policies/domain/evaluate-policy';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { PrismaPreflightDecisionRepository } from '../../src/modules/preflight/infrastructure/prisma-preflight-decision.repository';
import type { Decision } from '../../src/modules/policies/domain/decision';
import { testDatabaseUrl } from './test-database';

const workspaceId = `ws_db_${randomUUID()}`;
const otherWorkspaceId = `ws_db_${randomUUID()}`;
const from = new Date('2026-11-30T00:00:00.000Z');
const to = new Date('2026-12-01T00:00:00.000Z');

jest.setTimeout(30_000);

describe('Decision counts (database)', () => {
  let prisma: PrismaService;
  let decisions: PrismaPreflightDecisionRepository;

  beforeAll(async () => {
    const url = testDatabaseUrl();
    prisma = new PrismaService({
      get: () => url,
    } as unknown as ConfigService);
    decisions = new PrismaPreflightDecisionRepository(prisma);
    await prisma.workspace.createMany({
      data: [
        { id: workspaceId, name: 'Counts' },
        { id: otherWorkspaceId, name: 'Other' },
      ],
    });
  });

  afterAll(async () => {
    const workspaces = { in: [workspaceId, otherWorkspaceId] };
    await prisma.paymentRequest.deleteMany({
      where: { workspaceId: workspaces },
    });
    await prisma.workspace.deleteMany({ where: { id: workspaces } });
    await prisma.$disconnect();
  });

  async function store(
    decision: Decision,
    evaluatedAt: string,
    workspace = workspaceId,
  ): Promise<void> {
    await decisions.persist({
      workspaceId: workspace,
      agentId: 'agent_counts',
      idempotencyKey: randomUUID(),
      amountBaseUnits: '1',
      asset: 'USDC',
      network: 'eip155:84532',
      providerId: 'prov_counts',
      category: null,
      payToSnapshot: null,
      requestFingerprint: randomUUID(),
      orderId: null,
      createdBySubject: 'user-1',
      correlationId: null,
      policyId: 'policy_counts',
      policyVersion: 1,
      policyHash: 'a'.repeat(64),
      decision,
      reasonCodes: [],
      evaluatedAt: new Date(evaluatedAt),
      approvalExpiresAt: null,
      trustEvidence: providerTrustSnapshot(),
    });
  }

  it('groups one workspace by decision within the window', async () => {
    await store('ALLOW', '2026-11-30T00:00:00.000Z');
    await store('BLOCK', '2026-11-30T12:00:00.000Z');
    await store('BLOCK', '2026-11-30T23:59:59.999Z');
    // Outside the window or the workspace.
    await store('ALLOW', '2026-11-29T23:59:59.999Z');
    await store('REVIEW', '2026-12-01T00:00:00.000Z');
    await store('REVIEW', '2026-11-30T12:00:00.000Z', otherWorkspaceId);

    await expect(
      decisions.countByDecision(workspaceId, from, to),
    ).resolves.toEqual({ ALLOW: 1, REVIEW: 0, BLOCK: 2 });
  });
});
