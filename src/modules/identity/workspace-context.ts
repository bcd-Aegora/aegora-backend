import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { IncomingHttpHeaders } from 'http';
import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';
import type { AuthenticatedRequest } from './oidc-auth.guard';

export type WorkspaceContext = {
  workspaceId: string;
  userSubject: string;
  /** Agent the caller's API key is bound to. Null when unbound or a human. */
  apiKeyAgentId?: string | null;
};

export const WORKSPACE_HEADER = 'x-workspace-id';

/** The caller's workspace header, trimmed, or null when absent or blank. */
export function readWorkspaceId(request: {
  headers: IncomingHttpHeaders;
}): string | null {
  const header = request.headers[WORKSPACE_HEADER];
  const value = Array.isArray(header) ? header[0] : header;
  if (typeof value !== 'string' || value.trim().length === 0) {
    return null;
  }
  return value.trim();
}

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

    const workspaceId = readWorkspaceId(request);
    if (!workspaceId) {
      throw new AppError(
        ErrorCodes.WORKSPACE_HEADER_REQUIRED,
        'X-Workspace-Id header is required',
        400,
      );
    }

    return {
      workspaceId,
      userSubject,
      apiKeyAgentId: request.user?.apiKey?.agentId ?? null,
    };
  },
);
