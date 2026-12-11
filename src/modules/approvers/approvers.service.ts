import { Inject, Injectable } from '@nestjs/common';
import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';
import {
  CHAIN_SYNC_PORT,
  type ChainSyncJobRecord,
  type ChainSyncPort,
} from '../chain-sync/ports/chain-sync.port';
import type { WorkspaceAccess } from '../identity/ports/workspace-access.port';
import { WORKSPACE_ACCESS } from '../identity/ports/workspace-access.port';
import { WorkspacePermissions } from '../identity/workspace-permissions';
import {
  ApproverSetInvalidError,
  type WorkspaceApproverSet,
  validateApproverSet,
} from './domain/approver-set';
import {
  WORKSPACE_APPROVER_REPOSITORY,
  type WorkspaceApproverRepository,
} from './ports/workspace-approver.repository';

export type ReplaceApproverSetResult = {
  set: WorkspaceApproverSet;
  chainSyncJob: ChainSyncJobRecord;
};

@Injectable()
export class ApproversService {
  constructor(
    @Inject(WORKSPACE_APPROVER_REPOSITORY)
    private readonly approvers: WorkspaceApproverRepository,
    @Inject(WORKSPACE_ACCESS) private readonly workspaceAccess: WorkspaceAccess,
    @Inject(CHAIN_SYNC_PORT) private readonly chainSync: ChainSyncPort,
  ) {}

  async getApproverSet(command: {
    workspaceId: string;
    userSubject: string;
  }): Promise<WorkspaceApproverSet> {
    await this.workspaceAccess.assertCan(
      command.userSubject,
      command.workspaceId,
      WorkspacePermissions.APPROVERS_MANAGE,
    );
    return this.approvers.getApproverSet(command.workspaceId);
  }

  /**
   * Replaces the whole approver set and threshold, then enqueues one reconcile job.
   * The Postgres write is the source of truth; the chain catches up asynchronously.
   * Permission is checked before validation so an unauthorised caller learns nothing about the rules.
   */
  async replaceApproverSet(command: {
    workspaceId: string;
    userSubject: string;
    approvers: readonly string[];
    threshold: number;
  }): Promise<ReplaceApproverSetResult> {
    await this.workspaceAccess.assertCan(
      command.userSubject,
      command.workspaceId,
      WorkspacePermissions.APPROVERS_MANAGE,
    );

    let next: ReturnType<typeof validateApproverSet>;
    try {
      next = validateApproverSet({
        approvers: command.approvers,
        threshold: command.threshold,
      });
    } catch (error) {
      if (error instanceof ApproverSetInvalidError) {
        throw new AppError(ErrorCodes.VALIDATION_ERROR, error.message, 400);
      }
      throw error;
    }

    const set = await this.approvers.replaceApproverSet({
      workspaceId: command.workspaceId,
      actorSubject: command.userSubject,
      approvers: next.approvers,
      threshold: next.threshold,
    });
    const chainSyncJob = await this.chainSync.enqueueSetWorkspaceApprovers({
      workspaceId: command.workspaceId,
    });
    return { set, chainSyncJob };
  }
}
