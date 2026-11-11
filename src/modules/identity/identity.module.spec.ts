import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { validateEnv } from '../../app/config/validate-env';
import { OidcAuthGuard } from './oidc-auth.guard';
import { IdentityModule } from './identity.module';

describe('IdentityModule', () => {
  it('provides the auth guard with a token verifier', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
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
    await moduleRef.close();
  });
});
