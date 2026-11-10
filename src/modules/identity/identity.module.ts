import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DevBearerTokenVerifier } from '../../infrastructure/auth/dev-bearer-token-verifier';
import { JoseOidcTokenVerifier } from '../../infrastructure/auth/jose-oidc-token-verifier';
import { OidcAuthGuard } from './oidc-auth.guard';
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
      ): TokenVerifier => {
        const nodeEnv = config.get<string>('NODE_ENV') ?? 'development';
        const issuer = config.get<string>('JWT_ISSUER');
        if (nodeEnv === 'production' || (issuer && issuer.length > 0)) {
          return oidc;
        }
        return dev;
      },
      inject: [ConfigService, JoseOidcTokenVerifier, DevBearerTokenVerifier],
    },
    OidcAuthGuard,
  ],
  exports: [OidcAuthGuard, TOKEN_VERIFIER],
})
export class IdentityModule {}
