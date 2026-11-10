import { Module } from '@nestjs/common';
import { JoseOidcTokenVerifier } from '../../infrastructure/auth/jose-oidc-token-verifier';
import { OidcAuthGuard } from './oidc-auth.guard';
import { TOKEN_VERIFIER } from './token-verifier.port';

@Module({
  providers: [
    JoseOidcTokenVerifier,
    {
      provide: TOKEN_VERIFIER,
      useExisting: JoseOidcTokenVerifier,
    },
    OidcAuthGuard,
  ],
  exports: [OidcAuthGuard, TOKEN_VERIFIER],
})
export class IdentityModule {}
