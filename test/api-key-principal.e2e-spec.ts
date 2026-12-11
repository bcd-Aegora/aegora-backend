// The generated Prisma client does not load under the e2e Jest config. The
// access port only needs the class as a DI token, so stub it, as the unit specs do.
jest.mock('../src/infrastructure/database/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

import {
  Controller,
  Get,
  INestApplication,
  Inject,
  Module,
} from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { PrismaService } from '../src/infrastructure/database/prisma.service';
import { configureApp } from '../src/app/http/configure-app';
import { AllowApiKeys } from '../src/modules/identity/allow-api-keys.decorator';
import {
  API_KEY_VERIFIER,
  OidcAuthGuard,
} from '../src/modules/identity/oidc-auth.guard';
import { PrismaWorkspaceAccess } from '../src/modules/identity/prisma-workspace-access';
import {
  WORKSPACE_ACCESS,
  type WorkspaceAccess,
} from '../src/modules/identity/ports/workspace-access.port';
import { TOKEN_VERIFIER } from '../src/modules/identity/token-verifier.port';
import {
  CurrentWorkspace,
  type WorkspaceContext,
} from '../src/modules/identity/workspace-context';
import { WorkspacePermissions } from '../src/modules/identity/workspace-permissions';

/**
 * Real guard, decorator, and access port. Only the token verifiers and the
 * database are faked, so the tests exercise the actual request path.
 */

const keyRows: Record<
  string,
  { workspaceId: string; scopes: string[]; revokedAt: Date | null }
> = {
  key_1: { workspaceId: 'ws-1', scopes: ['preflight:run'], revokedAt: null },
  key_2: {
    workspaceId: 'ws-1',
    scopes: ['preflight:run'],
    revokedAt: new Date('2026-12-01T00:00:00Z'),
  },
};

const fakePrisma = {
  workspaceApiKey: {
    findUnique: ({ where }: { where: { id: string } }) =>
      Promise.resolve(keyRows[where.id] ?? null),
  },
  workspaceMembership: {
    findUnique: ({
      where,
    }: {
      where: {
        workspaceId_userSubject: { workspaceId: string; userSubject: string };
      };
    }) => {
      const { workspaceId, userSubject } = where.workspaceId_userSubject;
      const isOwner = workspaceId === 'ws-1' && userSubject === 'auth0|owner';
      return Promise.resolve(
        isOwner ? { id: 'membership_1', role: 'OWNER' } : null,
      );
    },
  },
};

const tokenVerifier = {
  verify: (token: string) => {
    if (token === 'owner-token')
      return Promise.resolve({ subject: 'auth0|owner' });
    // A forged identity token must not be able to claim a key principal.
    if (token === 'forged-token')
      return Promise.resolve({ subject: 'apikey:key_1' });
    return Promise.reject(new Error('bad token'));
  },
};

const apiKeyVerifier = {
  verify: (rawKey: string) => {
    if (rawKey === 'agk_live_good') {
      return Promise.resolve({
        subject: 'apikey:key_1',
        workspaceId: 'ws-1',
        apiKey: { id: 'key_1', agentId: 'agent_1' },
      });
    }
    if (rawKey === 'agk_live_revoked') {
      return Promise.resolve({
        subject: 'apikey:key_2',
        workspaceId: 'ws-1',
        apiKey: { id: 'key_2', agentId: null },
      });
    }
    return Promise.reject(new Error('unknown key'));
  },
};

@Controller('keyed')
class KeyedProbeController {
  constructor(
    @Inject(WORKSPACE_ACCESS) private readonly access: WorkspaceAccess,
  ) {}

  @Get('preflight')
  @AllowApiKeys()
  async preflight(@CurrentWorkspace() workspace: WorkspaceContext) {
    await this.access.assertCan(
      workspace.userSubject,
      workspace.workspaceId,
      WorkspacePermissions.PREFLIGHT_RUN,
    );
    return {
      subject: workspace.userSubject,
      apiKeyAgentId: workspace.apiKeyAgentId ?? null,
    };
  }

  @Get('approvals-decide')
  @AllowApiKeys()
  async decide(@CurrentWorkspace() workspace: WorkspaceContext) {
    await this.access.assertCan(
      workspace.userSubject,
      workspace.workspaceId,
      WorkspacePermissions.APPROVALS_DECIDE,
    );
    return { ok: true };
  }

  @Get('human-only')
  async humanOnly(@CurrentWorkspace() workspace: WorkspaceContext) {
    await this.access.assertCan(
      workspace.userSubject,
      workspace.workspaceId,
      WorkspacePermissions.PREFLIGHT_RUN,
    );
    return { ok: true };
  }
}

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true })],
  controllers: [KeyedProbeController],
  providers: [
    { provide: TOKEN_VERIFIER, useValue: tokenVerifier },
    { provide: API_KEY_VERIFIER, useValue: apiKeyVerifier },
    { provide: PrismaService, useValue: fakePrisma },
    { provide: WORKSPACE_ACCESS, useClass: PrismaWorkspaceAccess },
    { provide: APP_GUARD, useClass: OidcAuthGuard },
  ],
})
class ApiKeyPrincipalTestModule {}

describe('API key principals over HTTP (e2e)', () => {
  let app: INestApplication<App>;

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [ApiKeyPrincipalTestModule],
    }).compile();

    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('lets an active key with the scope reach an @AllowApiKeys() route', async () => {
    const res = await request(app.getHttpServer())
      .get('/v1/keyed/preflight')
      .set('authorization', 'Bearer agk_live_good')
      .set('x-workspace-id', 'ws-1')
      .expect(200);

    expect(res.body).toMatchObject({
      subject: 'apikey:key_1',
      apiKeyAgentId: 'agent_1',
    });
  });

  it('refuses a key on a route that is not marked for keys', async () => {
    await request(app.getHttpServer())
      .get('/v1/keyed/human-only')
      .set('authorization', 'Bearer agk_live_good')
      .set('x-workspace-id', 'ws-1')
      .expect(403);
  });

  it('refuses a key for a permission it was not granted, even on a marked route', async () => {
    await request(app.getHttpServer())
      .get('/v1/keyed/approvals-decide')
      .set('authorization', 'Bearer agk_live_good')
      .set('x-workspace-id', 'ws-1')
      .expect(403);
  });

  it('refuses a key used against another workspace', async () => {
    await request(app.getHttpServer())
      .get('/v1/keyed/preflight')
      .set('authorization', 'Bearer agk_live_good')
      .set('x-workspace-id', 'ws-2')
      .expect(403);
  });

  it('refuses a revoked key', async () => {
    await request(app.getHttpServer())
      .get('/v1/keyed/preflight')
      .set('authorization', 'Bearer agk_live_revoked')
      .set('x-workspace-id', 'ws-1')
      .expect(403);
  });

  it('refuses an identity token that claims a key subject', async () => {
    await request(app.getHttpServer())
      .get('/v1/keyed/preflight')
      .set('authorization', 'Bearer forged-token')
      .set('x-workspace-id', 'ws-1')
      .expect(401);
  });

  it('keeps human callers working on the same routes', async () => {
    await request(app.getHttpServer())
      .get('/v1/keyed/human-only')
      .set('authorization', 'Bearer owner-token')
      .set('x-workspace-id', 'ws-1')
      .expect(200);
  });
});
