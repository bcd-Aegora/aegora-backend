import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { PrismaAgentRepository } from '../../src/modules/agents/infrastructure/prisma-agent.repository';
import { PrismaApprovalRepository } from '../../src/modules/approvals/infrastructure/prisma-approval.repository';
import { PrismaSettlementContextAdapter } from '../../src/modules/payments/infrastructure/prisma-settlement-context.adapter';
import { PrismaTransactionRepository } from '../../src/modules/payments/infrastructure/prisma-transaction.repository';
import {
  Decisions,
  type Decision,
} from '../../src/modules/policies/domain/decision';
import { providerTrustSnapshot } from '../../src/modules/policies/domain/evaluate-policy';
import { PrismaPolicyRepository } from '../../src/modules/policies/infrastructure/prisma-policy.repository';
import { PrismaPreflightDecisionRepository } from '../../src/modules/preflight/infrastructure/prisma-preflight-decision.repository';
import { PrismaRiskAdapter } from '../../src/modules/preflight/infrastructure/prisma-risk.adapter';
import { testDatabaseUrl } from './test-database';

const workspaceId = `ws_db_${randomUUID()}`;
const payToA = `0x${'a'.repeat(40)}`;
const payToB = `0x${'b'.repeat(40)}`;

describe('Payment safety queries (database)', () => {
  let prisma: PrismaService;
  let decisions: PrismaPreflightDecisionRepository;
  let approvals: PrismaApprovalRepository;
  let risk: PrismaRiskAdapter;
  let agentId: string;
  let policyId: string;

  beforeAll(async () => {
    const url = testDatabaseUrl();
    prisma = new PrismaService({
      get: () => url,
    } as unknown as ConfigService);
    decisions = new PrismaPreflightDecisionRepository(prisma);
    approvals = new PrismaApprovalRepository(prisma);
    risk = new PrismaRiskAdapter(prisma);
    await prisma.workspace.create({
      data: { id: workspaceId, name: 'Payment safety' },
    });
  });

  beforeEach(async () => {
    // A fresh agent per test, so each starts with no payment history.
    const agent = await new PrismaAgentRepository(prisma).create({
      workspaceId,
      name: 'bot',
    });
    agentId = agent.id;
    const policy = await new PrismaPolicyRepository(prisma).createVersion({
      agentId,
      workspaceId,
      rules: {} as never,
      policyHash: 'hash',
      createdBySubject: 'user-1',
      activeFrom: null,
      expiresAt: null,
    });
    policyId = policy.id;
  });

  afterAll(async () => {
    await prisma.transaction.deleteMany({ where: { workspaceId } });
    await prisma.approvalRequest.deleteMany({ where: { workspaceId } });
    await prisma.paymentRequest.deleteMany({ where: { workspaceId } });
    // Agents and policies are removed by the cascade.
    await prisma.workspace.delete({ where: { id: workspaceId } });
    await prisma.$disconnect();
  });

  function record(decision: Decision, amount: string, payTo: string) {
    return decisions.persist({
      workspaceId,
      agentId,
      idempotencyKey: randomUUID(),
      amountBaseUnits: amount,
      asset: 'USDC',
      network: 'eip155:84532',
      providerId: 'prov_1',
      category: null,
      payToSnapshot: payTo,
      requestFingerprint: randomUUID(),
      orderId: null,
      createdBySubject: 'user-1',
      correlationId: null,
      policyId,
      policyVersion: 1,
      policyHash: 'hash',
      decision,
      reasonCodes: [],
      evaluatedAt: new Date(),
      trustEvidence: providerTrustSnapshot(),
      approvalExpiresAt:
        decision === Decisions.REVIEW
          ? new Date(Date.now() + 60 * 60 * 1000)
          : null,
    });
  }

  function snapshot(amountBaseUnits: string, payTo: string) {
    return risk.getRiskSnapshot({
      workspaceId,
      agentId,
      requestFingerprint: randomUUID(),
      providerId: 'prov_1',
      orderId: null,
      activePolicyVersion: 1,
      amountBaseUnits,
      payTo,
    });
  }

  it('never overwrites a finished transaction', async () => {
    const { requestId } = await record(Decisions.ALLOW, '1000', payToA);
    const transactions = new PrismaTransactionRepository(prisma);
    const created = await transactions.create({
      workspaceId,
      agentId,
      paymentRequestId: requestId,
      amountBaseUnits: '1000',
      asset: 'USDC',
      network: 'eip155:84532',
      providerId: 'prov_1',
      createdBySubject: 'user-1',
      correlationId: null,
    });
    await transactions.markSubmitted(created.id, new Date());
    const finish = (status: 'SETTLED' | 'UNCERTAIN') =>
      transactions.complete({
        id: created.id,
        status,
        settlementReference: null,
        failureDetail: null,
        completedAt: new Date(),
      });

    await expect(finish('UNCERTAIN')).resolves.toMatchObject({
      status: 'UNCERTAIN',
    });
    await expect(finish('SETTLED')).resolves.toMatchObject({
      status: 'SETTLED',
    });
    await expect(finish('UNCERTAIN')).resolves.toBeNull();
    await expect(transactions.findById(created.id)).resolves.toMatchObject({
      status: 'SETTLED',
    });
  });

  it('ignores blocked and unapproved requests as the change baseline', async () => {
    await record(Decisions.ALLOW, '1000', payToA);
    await record(Decisions.BLOCK, '50000', payToB);
    await record(Decisions.REVIEW, '50000', payToB);

    await expect(snapshot('50001', payToB)).resolves.toMatchObject({
      materialAmountChange: true,
      materialRecipientChange: true,
    });
  });

  it('uses an approved request as the new baseline', async () => {
    await record(Decisions.ALLOW, '1000', payToA);
    const reviewed = await record(Decisions.REVIEW, '50000', payToA);
    await approvals.decide({
      id: reviewed.approvalId!,
      status: 'APPROVED',
      decidedBySubject: 'user-1',
      decidedAt: new Date(),
      decisionNote: null,
    });

    await expect(snapshot('50001', payToA)).resolves.toMatchObject({
      materialAmountChange: false,
      materialRecipientChange: false,
    });
  });

  it('hands settlement the recipient and time seen at preflight', async () => {
    const result = await record(Decisions.ALLOW, '1000', payToA);

    const context = await new PrismaSettlementContextAdapter(
      prisma,
    ).findByPaymentRequestId(result.requestId);

    expect(context?.payToSnapshot).toBe(payToA);
    expect(context?.evaluatedAt.toISOString()).toBe(result.evaluatedAt);
  });
});
