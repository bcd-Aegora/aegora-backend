import { Injectable } from '@nestjs/common';
import type { AccessTokenClaims } from '../../modules/identity/access-token-claims';
import type { TokenVerifier } from '../../modules/identity/token-verifier.port';

/**
 * Local-only verifier used when JWT_ISSUER is unset outside production.
 * Accepts `Bearer dev` or `Bearer dev:<subject>`.
 */
@Injectable()
export class DevBearerTokenVerifier implements TokenVerifier {
  async verify(token: string): Promise<AccessTokenClaims> {
    const trimmed = token.trim();
    if (!trimmed) {
      throw new Error('Missing bearer token');
    }

    if (trimmed === 'dev') {
      return { subject: 'user_demo', workspaceId: 'ws_demo' };
    }

    if (trimmed.startsWith('dev:')) {
      const subject = trimmed.slice('dev:'.length).trim();
      if (!subject) {
        throw new Error('Dev token subject is missing');
      }
      return { subject, workspaceId: 'ws_demo' };
    }

    throw new Error('Unrecognized development bearer token');
  }
}
