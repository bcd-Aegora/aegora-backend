import { ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  InjectThrottlerOptions,
  InjectThrottlerStorage,
  ThrottlerGuard,
  type ThrottlerModuleOptions,
  type ThrottlerStorage,
} from '@nestjs/throttler';
import type { AuthenticatedRequest } from './oidc-auth.guard';
import {
  WORKSPACE_ACCESS,
  type WorkspaceAccess,
} from './ports/workspace-access.port';
import { readWorkspaceId } from './workspace-context';
import { rateLimitClass } from './workspace-rate-limit.config';

/**
 * Limits authenticated requests per workspace, with separate allowances for
 * reads and writes. Must run after OidcAuthGuard.
 *
 * The workspace header is set by the caller, so it is trusted only after
 * membership is confirmed. Any other request counts against the caller's own
 * bucket, so a made-up workspace ID gets no fresh allowance.
 */
@Injectable()
export class WorkspaceRateLimitGuard extends ThrottlerGuard {
  constructor(
    @InjectThrottlerOptions() options: ThrottlerModuleOptions,
    @InjectThrottlerStorage() storageService: ThrottlerStorage,
    reflector: Reflector,
    @Inject(WORKSPACE_ACCESS) private readonly workspaceAccess: WorkspaceAccess,
  ) {
    super(options, storageService, reflector);
  }

  /** Public routes set no user, so there is no caller to count. */
  protected override async shouldSkip(
    context: ExecutionContext,
  ): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    return !request.user;
  }

  protected override async getTracker(
    req: AuthenticatedRequest,
  ): Promise<string> {
    const subject = req.user?.subject ?? 'anonymous';
    const workspaceId = readWorkspaceId(req);
    if (workspaceId) {
      try {
        await this.workspaceAccess.assertMember(subject, workspaceId);
        return `workspace:${workspaceId}`;
      } catch {
        // Not a member. Fall through and count against the caller.
      }
    }
    return `user:${subject}`;
  }

  /**
   * One bucket per tracker across all routes, not one per route, and separate
   * buckets for reads and writes (see workspace-rate-limit.config.ts).
   */
  protected override generateKey(
    context: ExecutionContext,
    tracker: string,
    name: string,
  ): string {
    return `${name}:${tracker}:${rateLimitClass(context)}`;
  }
}
