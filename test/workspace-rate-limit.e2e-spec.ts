import { Controller, Get, INestApplication, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { configureApp } from '../src/app/http/configure-app';
import { OidcAuthGuard } from '../src/modules/identity/oidc-auth.guard';
import { WORKSPACE_ACCESS } from '../src/modules/identity/ports/workspace-access.port';
import { TOKEN_VERIFIER } from '../src/modules/identity/token-verifier.port';
import { WorkspaceRateLimitGuard } from '../src/modules/identity/workspace-rate-limit.guard';

const LIMIT = 60;

@Controller('workspace-probes')
class WorkspaceProbeController {
  @Get()
  get(): { ok: true } {
    return { ok: true };
  }
}

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
    ThrottlerModule.forRoot({
      throttlers: [{ ttl: 60_000, limit: LIMIT }],
    }),
  ],
  controllers: [WorkspaceProbeController],
  providers: [
    {
      provide: TOKEN_VERIFIER,
      useValue: {
        verify: () => Promise.resolve({ subject: 'user-1' }),
      },
    },
    {
      provide: WORKSPACE_ACCESS,
      useValue: {
        assertMember: () => Promise.resolve(),
        assertCan: () => Promise.resolve(),
      },
    },
    { provide: APP_GUARD, useClass: OidcAuthGuard },
    { provide: APP_GUARD, useClass: WorkspaceRateLimitGuard },
  ],
})
class RateLimitTestModule {}

describe('per-workspace rate limit (e2e)', () => {
  let app: INestApplication<App>;

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [RateLimitTestModule],
    }).compile();

    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('returns 429 with Retry-After once a workspace exceeds 60 requests a minute', async () => {
    const server = app.getHttpServer();
    const call = () =>
      request(server)
        .get('/v1/workspace-probes')
        .set('authorization', 'Bearer test-token')
        .set('x-workspace-id', 'ws-1');

    for (let i = 0; i < LIMIT; i += 1) {
      await call().expect(200);
    }

    await call().expect(429).expect('Retry-After', /^\d+$/);
  });
});
