import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DevBearerTokenVerifier } from '../../infrastructure/auth/dev-bearer-token-verifier';
import { JoseOidcTokenVerifier } from '../../infrastructure/auth/jose-oidc-token-verifier';
import { OidcAuthGuard } from './oidc-auth.guard';
import { selectTokenVerifier } from './select-token-verifier';
import { TOKEN_VERIFIER, type TokenVerifier } from './token-verifier.port';

@Module({
  providers: [
    JoseOidcTokenVerifier,
    DevBearerTokenVerifier,
    {
      provide: TOKEN_VERIFIER,
      useFactory: (
        config: ConfigService,
        oidc: JoseOidcTokenVerifier,
        dev: DevBearerTokenVerifier,
      ): TokenVerifier =>
        selectTokenVerifier({
          nodeEnv: config.get<string>('NODE_ENV'),
          jwtIssuer: config.get<string>('JWT_ISSUER'),
          oidc,
          dev,
        }),
      inject: [ConfigService, JoseOidcTokenVerifier, DevBearerTokenVerifier],
    },
    OidcAuthGuard,
  ],
  exports: [OidcAuthGuard, TOKEN_VERIFIER],
})
export class IdentityModule {}
