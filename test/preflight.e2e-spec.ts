import { INestApplication, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { configureApp } from '../src/app/http/configure-app';
import { ErrorCodes } from '../src/app/errors/error-codes';
import { AgentsController } from '../src/modules/agents/agents.controller';
import { AgentsService } from '../src/modules/agents/agents.service';
import { InMemoryAgentRepository } from '../src/modules/agents/infrastructure/in-memory-agent.repository';
import { AGENT_REPOSITORY } from '../src/modules/agents/ports/agent.repository';
import { InMemoryWorkspaceAccess } from '../src/modules/identity/in-memory-workspace-access';
import { OidcAuthGuard } from '../src/modules/identity/oidc-auth.guard';
import { WORKSPACE_ACCESS } from '../src/modules/identity/ports/workspace-access.port';
import { TOKEN_VERIFIER } from '../src/modules/identity/token-verifier.port';
import { InMemoryPolicyRepository } from '../src/modules/policies/infrastructure/in-memory-policy.repository';
import { PoliciesController } from '../src/modules/policies/policies.controller';
import { PoliciesService } from '../src/modules/policies/policies.service';
import { POLICY_REPOSITORY } from '../src/modules/policies/ports/policy.repository';
import { InMemoryPreflightDecisionRepository } from '../src/modules/preflight/infrastructure/in-memory-preflight-decision.repository';
import { InMemoryRiskAdapter } from '../src/modules/preflight/infrastructure/in-memory-risk.adapter';
import { StubTrustAdapter } from '../src/modules/preflight/infrastructure/stub-trust.adapter';
import { PreflightController } from '../src/modules/preflight/preflight.controller';
import { PreflightService } from '../src/modules/preflight/preflight.service';
import { PREFLIGHT_DECISION_REPOSITORY } from '../src/modules/preflight/ports/preflight-decision.repository';
import { RISK_PORT } from '../src/modules/preflight/ports/risk.port';
import { TRUST_PORT } from '../src/modules/preflight/ports/trust.port';

const workspaceId = 'ws_demo';

/** Mutable subject so role-denial cases can swap callers without rebuilding providers. */
const authState = { subject: 'user-1' };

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
  controllers: [AgentsController, PoliciesController, PreflightController],
  providers: [
    AgentsService,
    PoliciesService,
    PreflightService,
    InMemoryAgentRepository,
    InMemoryPolicyRepository,
    InMemoryPreflightDecisionRepository,
    InMemoryWorkspaceAccess,
    StubTrustAdapter,
    InMemoryRiskAdapter,
    { provide: AGENT_REPOSITORY, useExisting: InMemoryAgentRepository },
    { provide: POLICY_REPOSITORY, useExisting: InMemoryPolicyRepository },
    {
      provide: PREFLIGHT_DECISION_REPOSITORY,
      useExisting: InMemoryPreflightDecisionRepository,
    },
    { provide: WORKSPACE_ACCESS, useExisting: InMemoryWorkspaceAccess },
    { provide: TRUST_PORT, useExisting: StubTrustAdapter },
    { provide: RISK_PORT, useExisting: InMemoryRiskAdapter },
    {
      provide: TOKEN_VERIFIER,
      useValue: {
        verify: () => Promise.resolve({ subject: authState.subject }),
      },
    },
    { provide: APP_GUARD, useClass: OidcAuthGuard },
  ],
})
class PreflightHttpTestModule {}

describe('Preflight API (e2e)', () => {
  let app: INestApplication<App>;
  let workspaceAccess: InMemoryWorkspaceAccess;
  let agentId: string;

  beforeEach(async () => {
    authState.subject = 'user-1';
    const moduleRef = await Test.createTestingModule({
      imports: [PreflightHttpTestModule],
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

  it('evaluates ALLOW and returns the same decision for retries', async () => {
    const first = await request(app.getHttpServer())
      .post('/v1/preflight')
      .set('authorization', 'Bearer test-token')
      .set('x-workspace-id', workspaceId)
      .set('x-request-id', 'cor_preflight_1')
      .send({
        agentId,
        idempotencyKey: 'e2e-idem-allow-001',
        amountBaseUnits: '50000',
        asset: 'USDC',
        network: 'eip155:84532',
        providerId: 'prov_1',
        category: 'data',
      })
      .expect(201);

    expect(first.body).toMatchObject({
      decision: 'ALLOW',
      reasonCodes: ['ALLOW_WITHIN_POLICY'],
      policyVersion: 1,
      correlationId: 'cor_preflight_1',
      approvalId: null,
    });

    const second = await request(app.getHttpServer())
      .post('/v1/preflight')
      .set('authorization', 'Bearer test-token')
      .set('x-workspace-id', workspaceId)
      .send({
        agentId,
        idempotencyKey: 'e2e-idem-allow-001',
        amountBaseUnits: '50000',
        asset: 'USDC',
        network: 'eip155:84532',
        providerId: 'prov_1',
        category: 'data',
      })
      .expect(201);

    expect(second.body.requestId).toBe(first.body.requestId);
    expect(second.body.decisionId).toBe(first.body.decisionId);
  });

  it('returns REVIEW for amounts above the approval threshold', async () => {
    await request(app.getHttpServer())
      .post('/v1/preflight')
      .set('authorization', 'Bearer test-token')
      .set('x-workspace-id', workspaceId)
      .send({
        agentId,
        idempotencyKey: 'e2e-idem-review-001',
        amountBaseUnits: '150000',
        asset: 'USDC',
        network: 'eip155:84532',
        providerId: 'prov_1',
        category: 'data',
      })
      .expect(201)
      .expect(({ body }) => {
        expect(body.decision).toBe('REVIEW');
        expect(body.reasonCodes).toEqual(['APPROVAL_REQUIRED']);
      });
  });

  it('blocks a duplicate fingerprint submitted with a new idempotency key', async () => {
    const body = {
      agentId,
      amountBaseUnits: '50000',
      asset: 'USDC',
      network: 'eip155:84532',
      providerId: 'prov_1',
      category: 'data',
    };

    await request(app.getHttpServer())
      .post('/v1/preflight')
      .set('authorization', 'Bearer test-token')
      .set('x-workspace-id', workspaceId)
      .send({ ...body, idempotencyKey: 'e2e-idem-dup-first' })
      .expect(201)
      .expect(({ body: res }) => {
        expect(res.decision).toBe('ALLOW');
      });

    await request(app.getHttpServer())
      .post('/v1/preflight')
      .set('authorization', 'Bearer test-token')
      .set('x-workspace-id', workspaceId)
      .send({ ...body, idempotencyKey: 'e2e-idem-dup-second' })
      .expect(201)
      .expect(({ body: res }) => {
        expect(res.decision).toBe('BLOCK');
        expect(res.reasonCodes).toContain('DUPLICATE_REQUEST');
      });
  });

  it('rejects REVIEWER preflight with a structured role error', async () => {
    workspaceAccess.seed({
      workspaceId,
      userSubject: 'reviewer-1',
      role: 'REVIEWER',
    });
    authState.subject = 'reviewer-1';

    await request(app.getHttpServer())
      .post('/v1/preflight')
      .set('authorization', 'Bearer test-token')
      .set('x-workspace-id', workspaceId)
      .send({
        agentId,
        idempotencyKey: 'e2e-idem-reviewer-denied',
        amountBaseUnits: '50000',
        asset: 'USDC',
        network: 'eip155:84532',
        providerId: 'prov_1',
        category: 'data',
      })
      .expect(403)
      .expect(({ body }) => {
        expect(body.error.code).toBe(ErrorCodes.WORKSPACE_ROLE_DENIED);
      });
  });

  it('collapses concurrent identical preflight requests to one decision', async () => {
    const payload = {
      agentId,
      idempotencyKey: 'e2e-idem-concurrent-001',
      amountBaseUnits: '50000',
      asset: 'USDC',
      network: 'eip155:84532',
      providerId: 'prov_1',
      category: 'data',
    };

    const [first, second] = await Promise.all([
      request(app.getHttpServer())
        .post('/v1/preflight')
        .set('authorization', 'Bearer test-token')
        .set('x-workspace-id', workspaceId)
        .send(payload),
      request(app.getHttpServer())
        .post('/v1/preflight')
        .set('authorization', 'Bearer test-token')
        .set('x-workspace-id', workspaceId)
        .send(payload),
    ]);

    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.body.requestId).toBe(first.body.requestId);
    expect(second.body.decisionId).toBe(first.body.decisionId);
  });
});
