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
import { RecordingChainSyncAdapter } from '../src/modules/chain-sync/infrastructure/recording-chain-sync.adapter';
import { CHAIN_SYNC_PORT } from '../src/modules/chain-sync/ports/chain-sync.port';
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
    RecordingChainSyncAdapter,
    StubTrustAdapter,
    InMemoryRiskAdapter,
    { provide: AGENT_REPOSITORY, useExisting: InMemoryAgentRepository },
    { provide: CHAIN_SYNC_PORT, useExisting: RecordingChainSyncAdapter },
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

  describe('decision counts', () => {
    const today = () => new Date().toISOString().slice(0, 10);

    async function preflight(amountBaseUnits: string, name: string) {
      const response = await request(app.getHttpServer())
        .post('/v1/preflight')
        .set('authorization', 'Bearer test-token')
        .set('x-workspace-id', workspaceId)
        .send({
          agentId,
          idempotencyKey: `e2e-counts-${name}`,
          amountBaseUnits,
          asset: 'USDC',
          network: 'eip155:84532',
          providerId: `prov_${name}`,
          category: 'data',
        })
        .expect(201);
      return response.body.decision as string;
    }

    function counts(query = '', workspace = workspaceId) {
      return request(app.getHttpServer())
        .get(`/v1/preflight/decision-counts${query}`)
        .set('authorization', 'Bearer test-token')
        .set('x-workspace-id', workspace);
    }

    it('counts every decision today, including blocked requests', async () => {
      expect(await preflight('50000', 'allow')).toBe('ALLOW');
      expect(await preflight('150000', 'review')).toBe('REVIEW');
      expect(await preflight('300000', 'block-1')).toBe('BLOCK');
      expect(await preflight('300000', 'block-2')).toBe('BLOCK');
      // A retry with the same key is the same decision, not a new one.
      await preflight('300000', 'block-2');

      const response = await counts().expect(200);

      expect(response.body).toEqual({
        day: today(),
        allow: 1,
        review: 1,
        block: 2,
        total: 4,
      });
    });

    it('returns zeros for a day or a workspace without decisions', async () => {
      await preflight('50000', 'allow');
      workspaceAccess.seed({
        workspaceId: 'ws_other',
        userSubject: 'user-1',
        role: 'OWNER',
      });

      const otherDay = await counts('?day=2020-01-01').expect(200);
      const otherWorkspace = await counts('', 'ws_other').expect(200);

      expect(otherDay.body).toMatchObject({ day: '2020-01-01', total: 0 });
      expect(otherWorkspace.body).toMatchObject({ total: 0 });
    });

    it('lets a reviewer read the counts and refuses a non-member', async () => {
      workspaceAccess.seed({
        workspaceId,
        userSubject: 'user-reviewer',
        role: 'REVIEWER',
      });

      authState.subject = 'user-reviewer';
      await counts().expect(200);
      authState.subject = 'user-outsider';
      await counts().expect(403);
    });

    it.each(['yesterday', '2026-02-30', '2026-11-30T00:00:00Z', ''])(
      'rejects the day "%s"',
      async (day) => {
        await counts(`?day=${day}`).expect(400);
      },
    );
  });
});
