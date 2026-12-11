import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';
import type { AuthenticatedRequest, AuthMethod } from './oidc-auth.guard';

export type CurrentAuthContext = {
  method: AuthMethod;
  /** Verified bearer credential for this request. Never log or return it. */
  bearerToken: string;
};

/** How the current request authenticated, as recorded by `OidcAuthGuard`. */
export const CurrentAuth = createParamDecorator(
  (_data: unknown, context: ExecutionContext): CurrentAuthContext => {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!request.authMethod || !request.bearerToken) {
      throw new AppError(
        ErrorCodes.UNAUTHORIZED,
        'Authenticated request is required',
        401,
      );
    }
    return { method: request.authMethod, bearerToken: request.bearerToken };
  },
);
