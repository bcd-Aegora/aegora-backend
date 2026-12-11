import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DevAccountProfileReader } from '../../infrastructure/auth/dev-account-profile.reader';
import { DevBearerTokenVerifier } from '../../infrastructure/auth/dev-bearer-token-verifier';
import { JoseOidcTokenVerifier } from '../../infrastructure/auth/jose-oidc-token-verifier';
import { OidcUserinfoAccountProfileReader } from '../../infrastructure/auth/oidc-userinfo-account-profile.reader';
import { OidcAuthGuard } from './oidc-auth.guard';
import {
  ACCOUNT_PROFILE_READER,
  type AccountProfileReader,
} from './ports/account-profile.port';
import { selectIdentityAdapter } from './select-token-verifier';
import { TOKEN_VERIFIER, type TokenVerifier } from './token-verifier.port';

@Module({
  providers: [
    JoseOidcTokenVerifier,
    DevBearerTokenVerifier,
    OidcUserinfoAccountProfileReader,
    DevAccountProfileReader,
    {
      provide: TOKEN_VERIFIER,
      useFactory: (
        config: ConfigService,
        oidc: JoseOidcTokenVerifier,
        dev: DevBearerTokenVerifier,
      ): TokenVerifier =>
        selectIdentityAdapter<TokenVerifier>({
          nodeEnv: config.get<string>('NODE_ENV'),
          jwtIssuer: config.get<string>('JWT_ISSUER'),
          oidc,
          dev,
        }),
      inject: [ConfigService, JoseOidcTokenVerifier, DevBearerTokenVerifier],
    },
    {
      provide: ACCOUNT_PROFILE_READER,
      useFactory: (
        config: ConfigService,
        oidc: OidcUserinfoAccountProfileReader,
        dev: DevAccountProfileReader,
      ): AccountProfileReader =>
        selectIdentityAdapter<AccountProfileReader>({
          nodeEnv: config.get<string>('NODE_ENV'),
          jwtIssuer: config.get<string>('JWT_ISSUER'),
          oidc,
          dev,
        }),
      inject: [
        ConfigService,
        OidcUserinfoAccountProfileReader,
        DevAccountProfileReader,
      ],
    },
    OidcAuthGuard,
  ],
  exports: [OidcAuthGuard, TOKEN_VERIFIER, ACCOUNT_PROFILE_READER],
})
export class IdentityModule {}
