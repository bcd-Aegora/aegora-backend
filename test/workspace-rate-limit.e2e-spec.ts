import {
  Controller,
  Get,
  HttpCode,
  INestApplication,
  Module,
  Post,
} from '@nestjs/common';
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
import { workspaceRateLimitOptions } from '../src/modules/identity/workspace-rate-limit.config';

// Small limits through the real config, so the test stays fast.
const READS = 5;
const WRITES = 3;

@Controller('workspace-probes')
class WorkspaceProbeController {
  @Get()
  get(): { ok: true } {
    return { ok: true };
  }

  @Post()
  @HttpCode(200)
  post(): { ok: true } {
    return { ok: true };
  }
}

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
    ThrottlerModule.forRoot(
      workspaceRateLimitOptions({
        readsPerMinute: String(READS),
        writesPerMinute: String(WRITES),
      }),
    ),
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

  const read = () =>
    request(app.getHttpServer())
      .get('/v1/workspace-probes')
      .set('authorization', 'Bearer test-token')
      .set('x-workspace-id', 'ws-1');
  const write = () =>
    request(app.getHttpServer())
      .post('/v1/workspace-probes')
      .set('authorization', 'Bearer test-token')
      .set('x-workspace-id', 'ws-1');

  it('returns 429 with Retry-After once a workspace exceeds its read limit', async () => {
    for (let i = 0; i < READS; i += 1) {
      await read().expect(200).expect('X-RateLimit-Limit', String(READS));
    }

    await read().expect(429).expect('Retry-After', /^\d+$/);
  });

  it('keeps writes available after reads are used up, then limits them on their own', async () => {
    for (let i = 0; i < READS; i += 1) {
      await read().expect(200);
    }
    await read().expect(429);

    for (let i = 0; i < WRITES; i += 1) {
      await write().expect(200).expect('X-RateLimit-Limit', String(WRITES));
    }
    await write().expect(429).expect('Retry-After', /^\d+$/);
  });
});
