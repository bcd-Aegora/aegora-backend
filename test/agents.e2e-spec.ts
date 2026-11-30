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

const workspaceId = 'ws_demo';
const otherWorkspaceId = 'ws_other';

/** Mutable subject so rejected-auth cases can swap callers without rebuilding the module graph. */
const authState = { subject: 'user-1' };

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true })],
  controllers: [AgentsController],
  providers: [
    AgentsService,
    InMemoryAgentRepository,
    RecordingChainSyncAdapter,
    {
      provide: AGENT_REPOSITORY,
      useExisting: InMemoryAgentRepository,
    },
    {
      provide: CHAIN_SYNC_PORT,
      useExisting: RecordingChainSyncAdapter,
    },
    InMemoryWorkspaceAccess,
    {
      provide: WORKSPACE_ACCESS,
      useExisting: InMemoryWorkspaceAccess,
    },
    {
      provide: TOKEN_VERIFIER,
      useValue: {
        verify: () => Promise.resolve({ subject: authState.subject }),
      },
    },
    {
      provide: APP_GUARD,
      useClass: OidcAuthGuard,
    },
  ],
})
class AgentsHttpTestModule {}

describe('Agents API (e2e)', () => {
  let app: INestApplication<App>;
  let workspaceAccess: InMemoryWorkspaceAccess;
  let agents: InMemoryAgentRepository;

  beforeEach(async () => {
    authState.subject = 'user-1';
    const moduleRef = await Test.createTestingModule({
      imports: [AgentsHttpTestModule],
    }).compile();

    workspaceAccess = moduleRef.get(InMemoryWorkspaceAccess);
    agents = moduleRef.get(InMemoryAgentRepository);
    workspaceAccess.clear();
    agents.clear();
    workspaceAccess.seed({
      workspaceId,
      userSubject: 'user-1',
      role: 'OWNER',
    });
    workspaceAccess.seed({
      workspaceId: otherWorkspaceId,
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

  it('creates, lists, pauses and revokes an agent', async () => {
    const created = await request(app.getHttpServer())
      .post('/v1/agents')
      .set('authorization', 'Bearer test-token')
      .set('x-workspace-id', workspaceId)
      .send({
        name: 'ResearchBot',
        walletLabel: 'sandbox',
        network: 'hardhat',
      })
      .expect(201);

    expect(created.body).toMatchObject({
      name: 'ResearchBot',
      status: 'ACTIVE',
      workspaceId,
    });

    await request(app.getHttpServer())
      .get('/v1/agents')
      .set('authorization', 'Bearer test-token')
      .set('x-workspace-id', workspaceId)
      .expect(200)
      .expect(({ body }) => {
        expect(body).toHaveLength(1);
      });

    await request(app.getHttpServer())
      .post(`/v1/agents/${created.body.id}/pause`)
      .set('authorization', 'Bearer test-token')
      .set('x-workspace-id', workspaceId)
      .expect(201)
      .expect(({ body }) => {
        expect(body.status).toBe('PAUSED');
      });

    await request(app.getHttpServer())
      .post(`/v1/agents/${created.body.id}/revoke`)
      .set('authorization', 'Bearer test-token')
      .set('x-workspace-id', workspaceId)
      .expect(201)
      .expect(({ body }) => {
        expect(body.status).toBe('REVOKED');
      });
  });

  it('hides agents from other workspaces and returns structured errors', async () => {
    const created = await request(app.getHttpServer())
      .post('/v1/agents')
      .set('authorization', 'Bearer test-token')
      .set('x-workspace-id', workspaceId)
      .send({ name: 'ResearchBot' })
      .expect(201);

    await request(app.getHttpServer())
      .get(`/v1/agents/${created.body.id}`)
      .set('authorization', 'Bearer test-token')
      .set('x-workspace-id', otherWorkspaceId)
      .expect(404)
      .expect(({ body, headers }) => {
        expect(body).toEqual({
          error: {
            code: ErrorCodes.AGENT_NOT_FOUND,
            message: 'Agent not found',
            correlationId: headers['x-request-id'],
          },
        });
      });
  });

  it('requires the workspace header', async () => {
    await request(app.getHttpServer())
      .get('/v1/agents')
      .set('authorization', 'Bearer test-token')
      .expect(400)
      .expect(({ body }) => {
        expect(body.error.code).toBe(ErrorCodes.WORKSPACE_HEADER_REQUIRED);
      });
  });

  it('rejects a missing bearer token with a structured unauthorized error', async () => {
    await request(app.getHttpServer())
      .get('/v1/agents')
      .set('x-workspace-id', workspaceId)
      .expect(401)
      .expect(({ body, headers }) => {
        expect(body).toEqual({
          error: {
            code: ErrorCodes.UNAUTHORIZED,
            message: 'Missing bearer token',
            correlationId: headers['x-request-id'],
          },
        });
      });
  });

  it('rejects a caller who is not a workspace member', async () => {
    authState.subject = 'outsider';
    await request(app.getHttpServer())
      .get('/v1/agents')
      .set('authorization', 'Bearer test-token')
      .set('x-workspace-id', workspaceId)
      .expect(403)
      .expect(({ body }) => {
        expect(body.error.code).toBe(ErrorCodes.WORKSPACE_ACCESS_DENIED);
      });
  });

  it('rejects REVIEWER agent creation with a structured role error', async () => {
    workspaceAccess.seed({
      workspaceId,
      userSubject: 'reviewer-1',
      role: 'REVIEWER',
    });
    authState.subject = 'reviewer-1';

    await request(app.getHttpServer())
      .post('/v1/agents')
      .set('authorization', 'Bearer test-token')
      .set('x-workspace-id', workspaceId)
      .send({ name: 'NopeBot' })
      .expect(403)
      .expect(({ body }) => {
        expect(body.error.code).toBe(ErrorCodes.WORKSPACE_ROLE_DENIED);
      });
  });
});
