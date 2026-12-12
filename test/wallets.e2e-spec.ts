jest.mock('../src/infrastructure/database/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

import { INestApplication, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { Wallet } from 'ethers';
import request from 'supertest';
import { App } from 'supertest/types';
import { ErrorCodes } from '../src/app/errors/error-codes';
import { configureApp } from '../src/app/http/configure-app';
import {
  API_KEY_VERIFIER,
  OidcAuthGuard,
} from '../src/modules/identity/oidc-auth.guard';
import { TOKEN_VERIFIER } from '../src/modules/identity/token-verifier.port';
import { InMemoryWalletRepository } from '../src/modules/wallets/infrastructure/in-memory-wallet.repository';
import { WALLET_REPOSITORY } from '../src/modules/wallets/ports/wallet.repository';
import { WalletsController } from '../src/modules/wallets/wallets.controller';
import { WalletsService } from '../src/modules/wallets/wallets.service';

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true })],
  controllers: [WalletsController],
  providers: [
    WalletsService,
    { provide: WALLET_REPOSITORY, useClass: InMemoryWalletRepository },
    {
      provide: TOKEN_VERIFIER,
      useValue: {
        verify: (token: string) =>
          token === 'user-1'
            ? Promise.resolve({ subject: 'auth0|user-1', email: 'u1@x.com' })
            : token === 'user-2'
              ? Promise.resolve({ subject: 'auth0|user-2', email: 'u2@x.com' })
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
class WalletsTestModule {}

describe('Wallet linking endpoints (e2e)', () => {
  let app: INestApplication<App>;

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [WalletsTestModule],
    }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('challenges, verifies personal_sign, links, and unlinks a wallet', async () => {
    const signer = Wallet.createRandom();

    const challengeRes = await request(app.getHttpServer())
      .post('/v1/me/wallet/challenge')
      .set('Authorization', 'Bearer user-1')
      .send({ address: signer.address })
      .expect(200);

    expect(challengeRes.body.nonce).toBeTruthy();
    expect(challengeRes.body.message).toContain(signer.address);

    const signature = await signer.signMessage(
      challengeRes.body.message as string,
    );

    const linkRes = await request(app.getHttpServer())
      .post('/v1/me/wallet')
      .set('Authorization', 'Bearer user-1')
      .send({ signature })
      .expect(200);

    expect(linkRes.body).toEqual({
      address: signer.address,
      approverStatus: 'none',
    });

    const unlinkRes = await request(app.getHttpServer())
      .delete('/v1/me/wallet')
      .set('Authorization', 'Bearer user-1')
      .expect(200);

    expect(unlinkRes.body).toEqual({ unlinked: true });
  });

  it('rejects API keys with 403', async () => {
    const res = await request(app.getHttpServer())
      .post('/v1/me/wallet/challenge')
      .set('Authorization', 'Bearer agk_live_abc')
      .send({})
      .expect(403);

    expect(res.body.error.code).toBe(ErrorCodes.WORKSPACE_ROLE_DENIED);
  });
});
