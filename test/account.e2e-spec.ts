jest.mock('../src/infrastructure/database/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

import { INestApplication, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppError } from '../src/app/errors/app-error';
import { ErrorCodes } from '../src/app/errors/error-codes';
import { configureApp } from '../src/app/http/configure-app';
import { AccountController } from '../src/modules/account/account.controller';
import { AccountService } from '../src/modules/account/account.service';
import {
  API_KEY_VERIFIER,
  OidcAuthGuard,
} from '../src/modules/identity/oidc-auth.guard';
import { ACCOUNT_PROFILE_READER } from '../src/modules/identity/ports/account-profile.port';
import { TOKEN_VERIFIER } from '../src/modules/identity/token-verifier.port';
import { MembershipsService } from '../src/modules/memberships/memberships.service';
import { WalletsService } from '../src/modules/wallets/wallets.service';

const readProfile = jest.fn();
const listMyWorkspaces = jest.fn();
const getLinkedWallet = jest.fn();

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true })],
  controllers: [AccountController],
  providers: [
    AccountService,
    { provide: MembershipsService, useValue: { listMyWorkspaces } },
    { provide: WalletsService, useValue: { getLinkedWallet } },
    { provide: ACCOUNT_PROFILE_READER, useValue: { read: readProfile } },
    {
      provide: TOKEN_VERIFIER,
      useValue: {
        // `verified` carries an IdP-verified email; `fresh` does not yet.
        verify: (token: string) =>
          token === 'verified'
            ? Promise.resolve({ subject: 'auth0|1', email: 'a@x.com' })
            : token === 'fresh'
              ? Promise.resolve({ subject: 'auth0|1' })
              : Promise.reject(new Error('bad token')),
      },
    },
    {
      provide: API_KEY_VERIFIER,
      useValue: { verify: () => Promise.resolve({ subject: 'creator-1' }) },
    },
    { provide: APP_GUARD, useClass: OidcAuthGuard },
  ],
})
class AccountTestModule {}

describe('GET /v1/me (e2e)', () => {
  let app: INestApplication<App>;

  beforeEach(async () => {
    readProfile.mockReset();
    listMyWorkspaces.mockReset();
    getLinkedWallet.mockReset();
    listMyWorkspaces.mockResolvedValue([]);
    getLinkedWallet.mockResolvedValue(null);
    const moduleRef = await Test.createTestingModule({
      imports: [AccountTestModule],
    }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('requires a bearer token', async () => {
    await request(app.getHttpServer()).get('/v1/me').expect(401);
  });

  it('reports an unverified account without binding invites', async () => {
    readProfile.mockResolvedValue({ email: 'a@x.com', emailVerified: false });

    const response = await request(app.getHttpServer())
      .get('/v1/me')
      .set('Authorization', 'Bearer fresh')
      .expect(200);

    expect(response.body).toEqual({
      subject: 'auth0|1',
      email: 'a@x.com',
      emailVerified: false,
      workspaces: [],
      wallet: null,
    });
    expect(listMyWorkspaces).toHaveBeenCalledWith({
      userSubject: 'auth0|1',
      email: undefined,
    });
  });

  it('shows the invited workspace once the IdP says the email is verified', async () => {
    readProfile.mockResolvedValue({ email: 'a@x.com', emailVerified: true });
    listMyWorkspaces.mockResolvedValue([
      { id: 'ws-1', name: 'Acme', role: 'APPROVER' },
    ]);

    const response = await request(app.getHttpServer())
      .get('/v1/me')
      .set('Authorization', 'Bearer fresh')
      .expect(200);

    expect(response.body).toMatchObject({
      emailVerified: true,
      workspaces: [{ id: 'ws-1', name: 'Acme', role: 'APPROVER' }],
    });
    expect(listMyWorkspaces).toHaveBeenCalledWith({
      userSubject: 'auth0|1',
      email: 'a@x.com',
    });
  });

  it('skips the IdP when the token already carries a verified email', async () => {
    await request(app.getHttpServer())
      .get('/v1/me')
      .set('Authorization', 'Bearer verified')
      .expect(200);

    expect(readProfile).not.toHaveBeenCalled();
  });

  it('refuses API keys', async () => {
    const response = await request(app.getHttpServer())
      .get('/v1/me')
      .set('Authorization', 'Bearer agk_live_abc')
      .expect(403);

    expect(response.body.error.code).toBe(ErrorCodes.WORKSPACE_ROLE_DENIED);
  });

  it('answers 503 when the IdP cannot confirm the account, never "unverified"', async () => {
    readProfile.mockRejectedValue(
      new AppError(
        ErrorCodes.IDENTITY_PROVIDER_UNAVAILABLE,
        'Could not confirm your account with the identity provider. Try again in a moment.',
        503,
      ),
    );

    const response = await request(app.getHttpServer())
      .get('/v1/me')
      .set('Authorization', 'Bearer fresh')
      .expect(503);

    expect(response.body.error.code).toBe(
      ErrorCodes.IDENTITY_PROVIDER_UNAVAILABLE,
    );
    expect(JSON.stringify(response.body)).not.toContain('fresh');
  });
});
