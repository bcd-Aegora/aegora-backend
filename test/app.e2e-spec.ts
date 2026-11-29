import {
  Controller,
  Get,
  INestApplication,
  Post,
  Body,
  Module,
} from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { IsInt, Min } from 'class-validator';
import request from 'supertest';
import { App } from 'supertest/types';
import { configureApp } from '../src/app/http/configure-app';
import { HealthController } from '../src/modules/health/health.controller';
import { READINESS_PROBES } from '../src/modules/health/readiness-probe';
import { ReadinessService } from '../src/modules/health/readiness.service';
import { OidcAuthGuard } from '../src/modules/identity/oidc-auth.guard';
import { TOKEN_VERIFIER } from '../src/modules/identity/token-verifier.port';

class AmountProbeDto {
  @IsInt()
  @Min(1)
  amountBaseUnits!: number;
}

@Controller('probes')
class AmountProbeController {
  @Post()
  create(@Body() body: AmountProbeDto): AmountProbeDto {
    return body;
  }
}

@Controller('protected-probes')
class ProtectedProbeController {
  @Get()
  get(): { ok: true } {
    return { ok: true };
  }
}

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true })],
  controllers: [
    HealthController,
    AmountProbeController,
    ProtectedProbeController,
  ],
  providers: [
    ReadinessService,
    {
      provide: READINESS_PROBES,
      useValue: [],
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
class HttpTestModule {}

describe('HTTP foundation (e2e)', () => {
  let app: INestApplication<App>;

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [HttpTestModule],
    }).compile();

    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('GET /health/live is public and returns a request id', () => {
    return request(app.getHttpServer())
      .get('/health/live')
      .expect(200)
      .expect(({ body, headers }) => {
        expect(body).toEqual({ status: 'ok' });
        expect(headers['x-request-id']).toEqual(expect.any(String));
      });
  });

  it('GET /v1/protected-probes rejects a missing token with a structured error', () => {
    return request(app.getHttpServer())
      .get('/v1/protected-probes')
      .expect(401)
      .expect(({ body, headers }) => {
        expect(body).toEqual({
          error: {
            code: 'UNAUTHORIZED',
            message: 'Missing bearer token',
            correlationId: headers['x-request-id'],
          },
        });
      });
  });

  it('POST /v1/probes keeps money as an integer and rejects unknown fields', () => {
    return request(app.getHttpServer())
      .post('/v1/probes')
      .set('authorization', 'Bearer test-token')
      .send({ amountBaseUnits: '10', note: 'ignore-me' })
      .expect(400);
  });

  it('POST /v1/probes accepts an integer base-unit amount', () => {
    return request(app.getHttpServer())
      .post('/v1/probes')
      .set('authorization', 'Bearer test-token')
      .send({ amountBaseUnits: 10 })
      .expect(201)
      .expect({ amountBaseUnits: 10 });
  });

  it('serves the OpenAPI document', () => {
    return request(app.getHttpServer())
      .get('/docs-json')
      .expect(200)
      .expect(({ body }) => {
        expect(body.paths['/health/live']).toBeDefined();
      });
  });
});
