import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';
import type { AccessTokenClaims } from './access-token-claims';
import type { AuthenticatedRequest } from './oidc-auth.guard';

export type CurrentUserClaims = AccessTokenClaims;

export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): CurrentUserClaims => {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const subject = request.user?.subject?.trim();
    if (!subject) {
      throw new AppError(
        ErrorCodes.UNAUTHORIZED,
        'Authenticated subject is required',
        401,
      );
    }

    const claims: CurrentUserClaims = { subject };
    if (typeof request.user?.email === 'string' && request.user.email.trim()) {
      claims.email = request.user.email.trim();
    }
    if (
      typeof request.user?.workspaceId === 'string' &&
      request.user.workspaceId.trim()
    ) {
      claims.workspaceId = request.user.workspaceId.trim();
    }
    return claims;
  },
);
