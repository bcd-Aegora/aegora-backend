import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';
import type { AuthenticatedRequest } from './oidc-auth.guard';

export type WorkspaceContext = {
  workspaceId: string;
  userSubject: string;
};

export const CurrentWorkspace = createParamDecorator(
  (_data: unknown, context: ExecutionContext): WorkspaceContext => {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const userSubject = request.user?.subject;
    if (!userSubject) {
      throw new AppError(
        ErrorCodes.UNAUTHORIZED,
        'Authenticated subject is required',
        401,
      );
    }

    const header = request.headers['x-workspace-id'];
    const workspaceId = Array.isArray(header) ? header[0] : header;
    if (typeof workspaceId !== 'string' || workspaceId.trim().length === 0) {
      throw new AppError(
        ErrorCodes.WORKSPACE_HEADER_REQUIRED,
        'X-Workspace-Id header is required',
        400,
      );
    }

    return {
      workspaceId: workspaceId.trim(),
      userSubject,
    };
  },
);
