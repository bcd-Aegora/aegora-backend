import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { validateEnv } from '../../app/config/validate-env';
import { OidcAuthGuard } from './oidc-auth.guard';
import { DevAccountProfileReader } from '../../infrastructure/auth/dev-account-profile.reader';
import { IdentityModule } from './identity.module';
import { ACCOUNT_PROFILE_READER } from './ports/account-profile.port';

describe('IdentityModule', () => {
  it('provides the auth guard with a token verifier', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          // A developer's .env (JWT_ISSUER) must not change what this asserts.
          ignoreEnvFile: true,
          validate: validateEnv,
        }),
        IdentityModule,
      ],
      providers: [
        {
          provide: APP_GUARD,
          useExisting: OidcAuthGuard,
        },
      ],
    }).compile();

    expect(moduleRef.get(OidcAuthGuard)).toBeInstanceOf(OidcAuthGuard);
    // No JWT_ISSUER outside production: the dev reader pairs with Bearer dev.
    expect(moduleRef.get(ACCOUNT_PROFILE_READER)).toBeInstanceOf(
      DevAccountProfileReader,
    );
    await moduleRef.close();
  });
});
