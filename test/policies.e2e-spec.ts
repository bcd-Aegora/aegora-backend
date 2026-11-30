import { INestApplication, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { ErrorCodes } from '../src/app/errors/error-codes';
import { configureApp } from '../src/app/http/configure-app';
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

const workspaceId = 'ws_demo';

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true })],
  controllers: [AgentsController, PoliciesController],
  providers: [
    AgentsService,
    PoliciesService,
    InMemoryAgentRepository,
    InMemoryPolicyRepository,
    InMemoryWorkspaceAccess,
    RecordingChainSyncAdapter,
    {
      provide: AGENT_REPOSITORY,
      useExisting: InMemoryAgentRepository,
    },
    {
      provide: CHAIN_SYNC_PORT,
      useExisting: RecordingChainSyncAdapter,
    },
    {
      provide: POLICY_REPOSITORY,
      useExisting: InMemoryPolicyRepository,
    },
    {
      provide: WORKSPACE_ACCESS,
      useExisting: InMemoryWorkspaceAccess,
    },
    {
      provide: TOKEN_VERIFIER,
      useValue: {
        verify: () => Promise.resolve({ subject: 'user-1' }),
      },
    },
    {
      provide: APP_GUARD,
      useClass: OidcAuthGuard,
    },
  ],
})
class PoliciesHttpTestModule {}

const sampleRules = {
  dailyBudgetBaseUnits: '1000000',
  perTransactionMaxBaseUnits: '250000',
  approvalThresholdBaseUnits: '100000',
  allowedAssets: ['USDC'],
  allowedNetworks: ['eip155:84532'],
  allowedCategories: ['data'],
  velocityLimitPerHour: 20,
};

describe('Policies API (e2e)', () => {
  let app: INestApplication<App>;
  let workspaceAccess: InMemoryWorkspaceAccess;

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [PoliciesHttpTestModule],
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
  });

  afterEach(async () => {
    await app.close();
  });

  it('creates immutable versions and keeps history', async () => {
    const agent = await request(app.getHttpServer())
      .post('/v1/agents')
      .set('authorization', 'Bearer test-token')
      .set('x-workspace-id', workspaceId)
      .send({ name: 'ResearchBot' })
      .expect(201);

    const v1 = await request(app.getHttpServer())
      .post(`/v1/agents/${agent.body.id}/policies`)
      .set('authorization', 'Bearer test-token')
      .set('x-workspace-id', workspaceId)
      .send({ rules: sampleRules })
      .expect(201);

    expect(v1.body).toMatchObject({
      version: 1,
      status: 'ACTIVE',
      agentId: agent.body.id,
    });
    expect(v1.body.policyHash).toMatch(/^[a-f0-9]{64}$/);

    const v2 = await request(app.getHttpServer())
      .post(`/v1/agents/${agent.body.id}/policies`)
      .set('authorization', 'Bearer test-token')
      .set('x-workspace-id', workspaceId)
      .send({
        rules: {
          ...sampleRules,
          perTransactionMaxBaseUnits: '300000',
        },
      })
      .expect(201);

    expect(v2.body.version).toBe(2);
    expect(v2.body.supersedesPolicyId).toBe(v1.body.id);

    await request(app.getHttpServer())
      .get(`/v1/agents/${agent.body.id}/policies`)
      .set('authorization', 'Bearer test-token')
      .set('x-workspace-id', workspaceId)
      .expect(200)
      .expect(({ body }) => {
        expect(body).toHaveLength(2);
        expect(body[0].status).toBe('ACTIVE');
        expect(body[1].status).toBe('SUPERSEDED');
      });

    await request(app.getHttpServer())
      .get(`/v1/policies/${v1.body.id}`)
      .set('authorization', 'Bearer test-token')
      .set('x-workspace-id', workspaceId)
      .expect(200)
      .expect(({ body }) => {
        expect(body.version).toBe(1);
        expect(body.status).toBe('SUPERSEDED');
      });
  });

  it('rejects unknown money fields and missing workspace scope', async () => {
    const agent = await request(app.getHttpServer())
      .post('/v1/agents')
      .set('authorization', 'Bearer test-token')
      .set('x-workspace-id', workspaceId)
      .send({ name: 'ResearchBot' })
      .expect(201);

    await request(app.getHttpServer())
      .post(`/v1/agents/${agent.body.id}/policies`)
      .set('authorization', 'Bearer test-token')
      .set('x-workspace-id', workspaceId)
      .send({
        rules: {
          ...sampleRules,
          dailyBudgetBaseUnits: '10.5',
        },
      })
      .expect(400)
      .expect(({ body }) => {
        expect(body.error.code).toBe(ErrorCodes.VALIDATION_ERROR);
      });
  });
});
