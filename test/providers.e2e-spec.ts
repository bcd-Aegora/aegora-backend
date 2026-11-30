import { INestApplication, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { ErrorCodes } from '../src/app/errors/error-codes';
import { configureApp } from '../src/app/http/configure-app';
import { RecordingChainSyncAdapter } from '../src/modules/chain-sync/infrastructure/recording-chain-sync.adapter';
import { CHAIN_SYNC_PORT } from '../src/modules/chain-sync/ports/chain-sync.port';
import { InMemoryWorkspaceAccess } from '../src/modules/identity/in-memory-workspace-access';
import { OidcAuthGuard } from '../src/modules/identity/oidc-auth.guard';
import { WORKSPACE_ACCESS } from '../src/modules/identity/ports/workspace-access.port';
import { TOKEN_VERIFIER } from '../src/modules/identity/token-verifier.port';
import { InMemoryProviderRepository } from '../src/modules/providers/infrastructure/in-memory-provider.repository';
import { InMemoryServiceMetricsAdapter } from '../src/modules/providers/infrastructure/in-memory-service-metrics.adapter';
import { PROVIDER_REPOSITORY } from '../src/modules/providers/ports/provider.repository';
import { SERVICE_METRICS_PORT } from '../src/modules/providers/ports/service-metrics.port';
import { ProvidersController } from '../src/modules/providers/providers.controller';
import { ProvidersService } from '../src/modules/providers/providers.service';

const workspaceId = 'ws_demo';
const otherWorkspaceId = 'ws_other';
const authState = { subject: 'user-1' };

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true })],
  controllers: [ProvidersController],
  providers: [
    ProvidersService,
    InMemoryProviderRepository,
    RecordingChainSyncAdapter,
    { provide: PROVIDER_REPOSITORY, useExisting: InMemoryProviderRepository },
    { provide: CHAIN_SYNC_PORT, useExisting: RecordingChainSyncAdapter },
    InMemoryServiceMetricsAdapter,
    {
      provide: SERVICE_METRICS_PORT,
      useExisting: InMemoryServiceMetricsAdapter,
    },
    InMemoryWorkspaceAccess,
    { provide: WORKSPACE_ACCESS, useExisting: InMemoryWorkspaceAccess },
    {
      provide: TOKEN_VERIFIER,
      useValue: {
        verify: () => Promise.resolve({ subject: authState.subject }),
      },
    },
    { provide: APP_GUARD, useClass: OidcAuthGuard },
  ],
})
class ProvidersHttpTestModule {}

describe('Providers API (e2e)', () => {
  let app: INestApplication<App>;
  let workspaceAccess: InMemoryWorkspaceAccess;

  const call = (
    method: 'get' | 'post' | 'patch',
    path: string,
    workspace = workspaceId,
  ) =>
    request(app.getHttpServer())
      [method](path)
      .set('authorization', 'Bearer test-token')
      .set('x-workspace-id', workspace);

  async function createService(): Promise<string> {
    const provider = await call('post', '/v1/providers')
      .send({ name: 'Acme' })
      .expect(201);
    const created = await call(
      'post',
      `/v1/providers/${provider.body.id}/services`,
    )
      .send({
        externalKey: 'prov_demo',
        name: 'Feed',
        payTo: '0x00000000000000000000000000000000000000b2',
        network: 'eip155:84532',
        category: 'data',
      })
      .expect(201);
    return created.body.id as string;
  }

  beforeEach(async () => {
    authState.subject = 'user-1';
    const moduleRef = await Test.createTestingModule({
      imports: [ProvidersHttpTestModule],
    }).compile();
    workspaceAccess = moduleRef.get(InMemoryWorkspaceAccess);
    workspaceAccess.clear();
    workspaceAccess.seed({ workspaceId, userSubject: 'user-1', role: 'OWNER' });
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

  it('updates name and category and keeps the locked fields', async () => {
    const id = await createService();
    const res = await call('patch', `/v1/services/${id}`)
      .send({ name: 'Research feed', category: 'research' })
      .expect(200);
    expect(res.body).toMatchObject({
      id,
      name: 'Research feed',
      category: 'research',
      externalKey: 'prov_demo',
      payTo: '0x00000000000000000000000000000000000000b2',
      network: 'eip155:84532',
      status: 'ACTIVE',
    });
  });

  it('clears the category when null is sent', async () => {
    const id = await createService();
    const res = await call('patch', `/v1/services/${id}`)
      .send({ category: null })
      .expect(200);
    expect(res.body.category).toBeNull();
    expect(res.body.name).toBe('Feed');
  });

  it.each([
    ['payTo', { payTo: '0x00000000000000000000000000000000000000c3' }],
    ['network', { network: 'eip155:8453' }],
    ['externalKey', { externalKey: 'other_key' }],
    ['status', { status: 'PAUSED' }],
  ])('rejects the locked field %s', async (_field, body) => {
    const id = await createService();
    const res = await call('patch', `/v1/services/${id}`)
      .send({ name: 'Feed 2', ...body })
      .expect(400);
    expect(res.body.error.code).toBe(ErrorCodes.VALIDATION_ERROR);
  });

  it('rejects an empty body', async () => {
    const id = await createService();
    const res = await call('patch', `/v1/services/${id}`).send({}).expect(400);
    expect(res.body.error.code).toBe(ErrorCodes.VALIDATION_ERROR);
  });

  it('rejects a name that is too long', async () => {
    const id = await createService();
    await call('patch', `/v1/services/${id}`)
      .send({ name: 'x'.repeat(121) })
      .expect(400);
  });

  it('rejects a null name', async () => {
    const id = await createService();
    const res = await call('patch', `/v1/services/${id}`)
      .send({ name: null })
      .expect(400);
    expect(res.body.error.code).toBe(ErrorCodes.VALIDATION_ERROR);
  });

  it('returns 404 for a service in another workspace', async () => {
    const id = await createService();
    const res = await call('patch', `/v1/services/${id}`, otherWorkspaceId)
      .send({ name: 'Stolen' })
      .expect(404);
    expect(res.body.error.code).toBe(ErrorCodes.SERVICE_NOT_FOUND);
  });

  it('rejects REVIEWER with a role error', async () => {
    const id = await createService();
    workspaceAccess.seed({
      workspaceId,
      userSubject: 'reviewer-1',
      role: 'REVIEWER',
    });
    authState.subject = 'reviewer-1';
    const res = await call('patch', `/v1/services/${id}`)
      .send({ name: 'Nope' })
      .expect(403);
    expect(res.body.error.code).toBe(ErrorCodes.WORKSPACE_ROLE_DENIED);
  });

  describe('service history', () => {
    it('records register, edit, pause and resume newest first', async () => {
      const id = await createService();
      await call('patch', `/v1/services/${id}`)
        .send({ name: 'Research feed' })
        .expect(200);
      await call('post', `/v1/services/${id}/pause`).expect(201);
      await call('post', `/v1/services/${id}/resume`).expect(201);

      const res = await call('get', `/v1/services/${id}/history`).expect(200);
      expect(res.body.events.map((e: { action: string }) => e.action)).toEqual([
        'RESUMED',
        'PAUSED',
        'UPDATED',
        'REGISTERED',
      ]);
      const updated = res.body.events[2];
      expect(updated).toMatchObject({
        actorSubject: 'user-1',
        changes: { name: { from: 'Feed', to: 'Research feed' } },
      });
      expect(typeof updated.createdAt).toBe('string');
      expect(res.body.events[0].changes).toBeNull();
    });

    it('does not record a no-op edit', async () => {
      const id = await createService();
      await call('patch', `/v1/services/${id}`)
        .send({ name: 'Feed' })
        .expect(200);
      const res = await call('get', `/v1/services/${id}/history`).expect(200);
      expect(res.body.events).toHaveLength(1);
    });

    it('lets a reviewer read the history', async () => {
      const id = await createService();
      workspaceAccess.seed({
        workspaceId,
        userSubject: 'reviewer-1',
        role: 'REVIEWER',
      });
      authState.subject = 'reviewer-1';
      const res = await call('get', `/v1/services/${id}/history`).expect(200);
      expect(res.body.events).toHaveLength(1);
    });

    it('returns 404 for a service in another workspace', async () => {
      const id = await createService();
      const res = await call(
        'get',
        `/v1/services/${id}/history`,
        otherWorkspaceId,
      ).expect(404);
      expect(res.body.error.code).toBe(ErrorCodes.SERVICE_NOT_FOUND);
    });
  });
});
