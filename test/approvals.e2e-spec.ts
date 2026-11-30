import { INestApplication, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { configureApp } from '../src/app/http/configure-app';
import { AgentsController } from '../src/modules/agents/agents.controller';
import { AgentsService } from '../src/modules/agents/agents.service';
import { InMemoryAgentRepository } from '../src/modules/agents/infrastructure/in-memory-agent.repository';
import { AGENT_REPOSITORY } from '../src/modules/agents/ports/agent.repository';
import { RecordingChainSyncAdapter } from '../src/modules/chain-sync/infrastructure/recording-chain-sync.adapter';
import { CHAIN_SYNC_PORT } from '../src/modules/chain-sync/ports/chain-sync.port';
import { ApprovalsController } from '../src/modules/approvals/approvals.controller';
import { ApprovalsService } from '../src/modules/approvals/approvals.service';
import { InMemoryApprovalRepository } from '../src/modules/approvals/infrastructure/in-memory-approval.repository';
import { APPROVAL_REPOSITORY } from '../src/modules/approvals/ports/approval.repository';
import { InMemoryWorkspaceAccess } from '../src/modules/identity/in-memory-workspace-access';
import { OidcAuthGuard } from '../src/modules/identity/oidc-auth.guard';
import { WORKSPACE_ACCESS } from '../src/modules/identity/ports/workspace-access.port';
import { TOKEN_VERIFIER } from '../src/modules/identity/token-verifier.port';
import { InMemoryPolicyRepository } from '../src/modules/policies/infrastructure/in-memory-policy.repository';
import { PoliciesController } from '../src/modules/policies/policies.controller';
import { PoliciesService } from '../src/modules/policies/policies.service';
import { POLICY_REPOSITORY } from '../src/modules/policies/ports/policy.repository';
import { InMemoryPreflightDecisionRepository } from '../src/modules/preflight/infrastructure/in-memory-preflight-decision.repository';
import { StubRiskAdapter } from '../src/modules/preflight/infrastructure/stub-risk.adapter';
import { StubTrustAdapter } from '../src/modules/preflight/infrastructure/stub-trust.adapter';
import { PreflightController } from '../src/modules/preflight/preflight.controller';
import { PreflightService } from '../src/modules/preflight/preflight.service';
import { PREFLIGHT_DECISION_REPOSITORY } from '../src/modules/preflight/ports/preflight-decision.repository';
import { RISK_PORT } from '../src/modules/preflight/ports/risk.port';
import { TRUST_PORT } from '../src/modules/preflight/ports/trust.port';

const workspaceId = 'ws_demo';

const sampleRules = {
  dailyBudgetBaseUnits: '1000000',
  perTransactionMaxBaseUnits: '250000',
  approvalThresholdBaseUnits: '100000',
  allowedAssets: ['USDC'],
  allowedNetworks: ['eip155:84532'],
  allowedCategories: ['data'],
  velocityLimitPerHour: 20,
};

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true })],
  controllers: [
    AgentsController,
    PoliciesController,
    PreflightController,
    ApprovalsController,
  ],
  providers: [
    AgentsService,
    PoliciesService,
    PreflightService,
    ApprovalsService,
    InMemoryAgentRepository,
    InMemoryPolicyRepository,
    InMemoryApprovalRepository,
    InMemoryPreflightDecisionRepository,
    InMemoryWorkspaceAccess,
    RecordingChainSyncAdapter,
    StubTrustAdapter,
    StubRiskAdapter,
    { provide: AGENT_REPOSITORY, useExisting: InMemoryAgentRepository },
    { provide: CHAIN_SYNC_PORT, useExisting: RecordingChainSyncAdapter },
    { provide: POLICY_REPOSITORY, useExisting: InMemoryPolicyRepository },
    { provide: APPROVAL_REPOSITORY, useExisting: InMemoryApprovalRepository },
    {
      provide: PREFLIGHT_DECISION_REPOSITORY,
      useExisting: InMemoryPreflightDecisionRepository,
    },
    { provide: WORKSPACE_ACCESS, useExisting: InMemoryWorkspaceAccess },
    { provide: TRUST_PORT, useExisting: StubTrustAdapter },
    { provide: RISK_PORT, useExisting: StubRiskAdapter },
    {
      provide: TOKEN_VERIFIER,
      useValue: {
        verify: () => Promise.resolve({ subject: 'user-1' }),
      },
    },
    { provide: APP_GUARD, useClass: OidcAuthGuard },
  ],
})
class ApprovalsHttpTestModule {}

describe('Approvals API (e2e)', () => {
  let app: INestApplication<App>;
  let workspaceAccess: InMemoryWorkspaceAccess;
  let agentId: string;

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [ApprovalsHttpTestModule],
    }).compile();

    workspaceAccess = moduleRef.get(InMemoryWorkspaceAccess);
    workspaceAccess.clear();
    workspaceAccess.seed({
      workspaceId,
      userSubject: 'user-1',
      role: 'OWNER',
    });

    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();

    const agent = await request(app.getHttpServer())
      .post('/v1/agents')
      .set('authorization', 'Bearer test-token')
      .set('x-workspace-id', workspaceId)
      .send({ name: 'ResearchBot' })
      .expect(201);
    agentId = agent.body.id;

    await request(app.getHttpServer())
      .post(`/v1/agents/${agentId}/policies`)
      .set('authorization', 'Bearer test-token')
      .set('x-workspace-id', workspaceId)
      .send({ rules: sampleRules })
      .expect(201);
  });

  afterEach(async () => {
    await app.close();
  });

  it('creates a pending approval from REVIEW preflight and accepts a human decision', async () => {
    const preflight = await request(app.getHttpServer())
      .post('/v1/preflight')
      .set('authorization', 'Bearer test-token')
      .set('x-workspace-id', workspaceId)
      .send({
        agentId,
        idempotencyKey: 'e2e-approval-001',
        amountBaseUnits: '150000',
        asset: 'USDC',
        network: 'eip155:84532',
        providerId: 'prov_1',
        category: 'data',
      })
      .expect(201);

    expect(preflight.body.decision).toBe('REVIEW');
    expect(preflight.body.approvalId).toEqual(expect.any(String));

    await request(app.getHttpServer())
      .get('/v1/approvals?status=PENDING')
      .set('authorization', 'Bearer test-token')
      .set('x-workspace-id', workspaceId)
      .expect(200)
      .expect(({ body }) => {
        expect(body).toHaveLength(1);
        expect(body[0].id).toBe(preflight.body.approvalId);
      });

    await request(app.getHttpServer())
      .post(`/v1/approvals/${preflight.body.approvalId}/approve`)
      .set('authorization', 'Bearer test-token')
      .set('x-workspace-id', workspaceId)
      .send({ note: 'Approved for demo' })
      .expect(201)
      .expect(({ body }) => {
        expect(body.status).toBe('APPROVED');
        expect(body.decidedBySubject).toBe('user-1');
        expect(body.decisionNote).toBe('Approved for demo');
      });
  });
});
