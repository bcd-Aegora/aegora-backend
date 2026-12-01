import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { AccessTokenClaims } from '../../modules/identity/access-token-claims';
import { TokenVerifier } from '../../modules/identity/token-verifier.port';

@Injectable()
export class JoseOidcTokenVerifier implements TokenVerifier {
  private readonly logger = new Logger(JoseOidcTokenVerifier.name);
  private jwks: ReturnType<typeof createRemoteJWKSet> | undefined;
  private jwksIssuer: string | undefined;

  constructor(private readonly configService: ConfigService) {}

  async verify(token: string): Promise<AccessTokenClaims> {
    const issuer = this.configService.get<string>('JWT_ISSUER');
    const audience = this.configService.get<string>('JWT_AUDIENCE');
    if (!issuer || !audience) {
      throw new Error('OIDC verifier is not configured');
    }

    try {
      const jwks = await this.getJwks(issuer);
      const { payload } = await jwtVerify(token, jwks, { issuer, audience });
      if (!payload.sub) {
        throw new Error('Token subject is missing');
      }

      const workspaceClaim = payload.workspace_id;
      const emailClaim = payload.email;
      return {
        subject: payload.sub,
        workspaceId:
          typeof workspaceClaim === 'string' ? workspaceClaim : undefined,
        email: typeof emailClaim === 'string' ? emailClaim : undefined,
      };
    } catch (error) {
      this.logger.warn(
        `OIDC token rejected: ${error instanceof Error ? error.name : 'Error'}`,
      );
      throw error;
    }
  }

  private async getJwks(issuer: string) {
    if (this.jwks && this.jwksIssuer === issuer) {
      return this.jwks;
    }

    const discoveryUrl = new URL(
      '.well-known/openid-configuration',
      issuer.endsWith('/') ? issuer : `${issuer}/`,
    );
    const response = await fetch(discoveryUrl);
    if (!response.ok) {
      throw new Error('OIDC discovery failed');
    }

    const document = (await response.json()) as { jwks_uri?: unknown };
    if (typeof document.jwks_uri !== 'string') {
      throw new Error('OIDC discovery is missing jwks_uri');
    }

    this.jwks = createRemoteJWKSet(new URL(document.jwks_uri));
    this.jwksIssuer = issuer;
    return this.jwks;
  }
}
