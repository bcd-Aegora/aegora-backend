import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request } from 'express';
import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';
import type { AccessTokenClaims } from './access-token-claims';
import { ALLOW_API_KEYS_KEY } from './allow-api-keys.decorator';
import { isApiKeySubject } from './api-key-principal';
import { IS_PUBLIC_KEY } from './public.decorator';
import { TOKEN_VERIFIER, type TokenVerifier } from './token-verifier.port';

export const API_KEY_VERIFIER = Symbol('API_KEY_VERIFIER');

export interface ApiKeyVerifier {
  verify(rawKey: string, workspaceHeader?: string): Promise<AccessTokenClaims>;
}

/**
 * How the caller proved who they are. A person signs in through the IdP
 * (`user_token`, also the local `Bearer dev` token). An agent or script uses a
 * workspace API key (`api_key`), whose subject is the key's creator, not a
 * person at the keyboard.
 */
export type AuthMethod = 'user_token' | 'api_key';

export type AuthenticatedRequest = Request & {
  user?: AccessTokenClaims;
  authMethod?: AuthMethod;
  /**
   * The verified bearer credential, kept for this request only so an adapter
   * can call the IdP on the caller's behalf (OIDC userinfo). Never log it.
   */
  bearerToken?: string;
};

@Injectable()
export class OidcAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(TOKEN_VERIFIER) private readonly tokenVerifier: TokenVerifier,
    @Optional()
    @Inject(API_KEY_VERIFIER)
    private readonly apiKeyVerifier?: ApiKeyVerifier,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const header = request.headers.authorization;
    if (typeof header !== 'string' || !header.startsWith('Bearer ')) {
      throw new UnauthorizedException('Missing bearer token');
    }

    const token = header.slice('Bearer '.length).trim();
    if (!token) {
      throw new UnauthorizedException('Missing bearer token');
    }

    if (token.startsWith('agk_live_') && this.apiKeyVerifier) {
      const headerWs =
        typeof request.headers['x-workspace-id'] === 'string'
          ? request.headers['x-workspace-id']
          : undefined;
      try {
        request.user = await this.apiKeyVerifier.verify(token, headerWs);
        request.authMethod = 'api_key';
        request.bearerToken = token;
      } catch {
        throw new UnauthorizedException('Invalid or revoked API key');
      }
      this.assertApiKeyRouteAllowed(context);
      return true;
    }

    try {
      const claims = await this.tokenVerifier.verify(token);
      // The `apikey:` subject space belongs to verified keys. An identity token
      // must not be able to claim it.
      if (isApiKeySubject(claims.subject)) {
        throw new Error('reserved subject');
      }
      request.user = claims;
      request.authMethod = 'user_token';
      request.bearerToken = token;
      return true;
    } catch {
      throw new UnauthorizedException('Invalid bearer token');
    }
  }

  /** Default deny: a key reaches only handlers explicitly marked @AllowApiKeys(). */
  private assertApiKeyRouteAllowed(context: ExecutionContext): void {
    const allowed = this.reflector.getAllAndOverride<boolean>(
      ALLOW_API_KEYS_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!allowed) {
      throw new AppError(
        ErrorCodes.WORKSPACE_ROLE_DENIED,
        'API keys cannot call this endpoint',
        403,
      );
    }
  }
}
