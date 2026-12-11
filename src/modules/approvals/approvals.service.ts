import { Inject, Injectable, Optional } from '@nestjs/common';
import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';
import type { WorkspaceAccess } from '../identity/ports/workspace-access.port';
import { WORKSPACE_ACCESS } from '../identity/ports/workspace-access.port';
import { WorkspacePermissions } from '../identity/workspace-permissions';
import { BUDGET_PORT, type BudgetPort } from '../risk/ports/budget.port';
import {
  WEBHOOK_DISPATCHER,
  type WebhookDispatcher,
} from '../webhooks/ports/webhook-dispatcher.port';
import type { ApprovalRecord } from './domain/approval';
import { ApprovalStatuses } from './domain/approval-status';
import {
  APPROVAL_REPOSITORY,
  type ApprovalRepository,
} from './ports/approval.repository';

export type DecideApprovalCommand = {
  workspaceId: string;
  userSubject: string;
  approvalId: string;
  note?: string | null;
  now?: Date;
};

@Injectable()
export class ApprovalsService {
  constructor(
    @Inject(APPROVAL_REPOSITORY) private readonly approvals: ApprovalRepository,
    @Inject(WORKSPACE_ACCESS) private readonly workspaceAccess: WorkspaceAccess,
    @Optional() @Inject(BUDGET_PORT) private readonly budget?: BudgetPort,
    @Optional()
    @Inject(WEBHOOK_DISPATCHER)
    private readonly webhooks?: WebhookDispatcher,
  ) {}

  async list(
    workspaceId: string,
    userSubject: string,
    status?: (typeof ApprovalStatuses)[keyof typeof ApprovalStatuses],
  ): Promise<ApprovalRecord[]> {
    await this.workspaceAccess.assertCan(
      userSubject,
      workspaceId,
      WorkspacePermissions.APPROVALS_READ,
    );
    const rows = await this.approvals.listByWorkspace(workspaceId, status);
    return Promise.all(
      rows.map((row) => this.materializeExpiry(row, new Date())),
    );
  }

  async get(
    workspaceId: string,
    userSubject: string,
    approvalId: string,
    now = new Date(),
  ): Promise<ApprovalRecord> {
    await this.workspaceAccess.assertCan(
      userSubject,
      workspaceId,
      WorkspacePermissions.APPROVALS_READ,
    );
    const row = await this.requireInWorkspace(workspaceId, approvalId);
    return this.materializeExpiry(row, now);
  }

  async approve(command: DecideApprovalCommand): Promise<ApprovalRecord> {
    return this.decide(command, ApprovalStatuses.APPROVED);
  }

  async reject(command: DecideApprovalCommand): Promise<ApprovalRecord> {
    return this.decide(command, ApprovalStatuses.REJECTED);
  }

  private async decide(
    command: DecideApprovalCommand,
    nextStatus:
      typeof ApprovalStatuses.APPROVED | typeof ApprovalStatuses.REJECTED,
  ): Promise<ApprovalRecord> {
    await this.workspaceAccess.assertCan(
      command.userSubject,
      command.workspaceId,
      WorkspacePermissions.APPROVALS_DECIDE,
    );
    const now = command.now ?? new Date();
    const current = await this.materializeExpiry(
      await this.requireInWorkspace(command.workspaceId, command.approvalId),
      now,
    );

    if (current.status === ApprovalStatuses.EXPIRED) {
      throw new AppError(
        ErrorCodes.APPROVAL_EXPIRED,
        'Approval has expired and cannot be decided',
        409,
      );
    }
    if (current.status !== ApprovalStatuses.PENDING) {
      throw new AppError(
        ErrorCodes.APPROVAL_NOT_PENDING,
        `Approval is ${current.status} and cannot be decided again`,
        409,
      );
    }

    const updated = await this.approvals.decide({
      id: current.id,
      status: nextStatus,
      decidedBySubject: command.userSubject,
      decidedAt: now,
      decisionNote: command.note?.trim() ? command.note.trim() : null,
    });
    if (!updated) {
      throw new AppError(
        ErrorCodes.APPROVAL_NOT_FOUND,
        'Approval not found',
        404,
      );
    }

    if (this.budget && nextStatus === ApprovalStatuses.REJECTED) {
      await this.budget.release(updated.paymentRequestId);
    }

    if (this.webhooks) {
      const event =
        nextStatus === ApprovalStatuses.APPROVED
          ? 'approval.approved'
          : 'approval.rejected';
      void this.webhooks
        .dispatchEvent(updated.workspaceId, event, {
          approvalId: updated.id,
          paymentRequestId: updated.paymentRequestId,
          status: updated.status,
          decidedBySubject: updated.decidedBySubject,
          decidedAt: updated.decidedAt?.toISOString() ?? null,
        })
        .catch(() => {});
    }

    return updated;
  }

  private async requireInWorkspace(
    workspaceId: string,
    approvalId: string,
  ): Promise<ApprovalRecord> {
    const row = await this.approvals.findById(approvalId);
    if (!row || row.workspaceId !== workspaceId) {
      throw new AppError(
        ErrorCodes.APPROVAL_NOT_FOUND,
        'Approval not found',
        404,
      );
    }
    return row;
  }

  private async materializeExpiry(
    row: ApprovalRecord,
    now: Date,
  ): Promise<ApprovalRecord> {
    if (
      row.status === ApprovalStatuses.PENDING &&
      row.expiresAt.getTime() <= now.getTime()
    ) {
      const expired = await this.approvals.decide({
        id: row.id,
        status: ApprovalStatuses.EXPIRED,
        decidedBySubject: null,
        decidedAt: now,
        decisionNote: null,
      });
      if (this.budget) {
        await this.budget.release(row.paymentRequestId);
      }
      return (
        expired ?? { ...row, status: ApprovalStatuses.EXPIRED, decidedAt: now }
      );
    }
    return row;
  }
}
