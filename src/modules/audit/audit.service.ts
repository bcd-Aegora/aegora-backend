import { Inject, Injectable } from '@nestjs/common';
import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';
import type { WorkspaceAccess } from '../identity/ports/workspace-access.port';
import { WORKSPACE_ACCESS } from '../identity/ports/workspace-access.port';
import { WorkspacePermissions } from '../identity/workspace-permissions';
import {
  buildAuditTimeline,
  type AuditTimeline,
} from './domain/audit-timeline';
import {
  AUDIT_TIMELINE_PORT,
  type AuditTimelinePort,
} from './ports/audit-timeline.port';

@Injectable()
export class AuditService {
  constructor(
    @Inject(AUDIT_TIMELINE_PORT)
    private readonly timelines: AuditTimelinePort,
    @Inject(WORKSPACE_ACCESS) private readonly workspaceAccess: WorkspaceAccess,
  ) {}

  async getTimeline(
    workspaceId: string,
    userSubject: string,
    paymentRequestId: string,
  ): Promise<AuditTimeline> {
    await this.workspaceAccess.assertCan(
      userSubject,
      workspaceId,
      WorkspacePermissions.PAYMENTS_READ,
    );

    const loaded = await this.timelines.load(workspaceId, paymentRequestId);
    if (!loaded) {
      throw new AppError(
        ErrorCodes.PAYMENT_REQUEST_NOT_FOUND,
        'Payment request not found',
        404,
      );
    }
    return buildAuditTimeline(loaded);
  }
}
