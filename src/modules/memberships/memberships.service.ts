import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import {
  CHAIN_SYNC_PORT,
  type ChainSyncPort,
} from '../chain-sync/ports/chain-sync.port';
import {
  WORKSPACE_ACCESS,
  type WorkspaceAccess,
} from '../identity/ports/workspace-access.port';
import {
  WorkspacePermissions,
  WorkspaceRoles,
  roleAllows,
  type WorkspaceRoleName,
} from '../identity/workspace-permissions';
import {
  isPendingSubject,
  normalizeEmail,
  pendingSubjectForEmail,
} from './pending-subject';
import {
  INVITE_NOTIFIER,
  type InviteEmailOutcome,
  type InviteNotifier,
} from './ports/invite-notifier.port';
import {
  DEFAULT_WORKSPACE_LIMIT_PER_OWNER,
  WORKSPACE_LIMIT_PER_OWNER,
  workspaceLimitMessage,
} from './workspace-limit';

export type MembershipStatus = 'pending' | 'active';

/**
 * Abuse bound from ADR-0013: at most this many invite emails per workspace in
 * a rolling window, counted from email-bearing membership rows. Adds past the
 * cap still succeed; only the email is skipped.
 */
export const INVITE_EMAIL_CAP_PER_WINDOW = 20;
export const INVITE_EMAIL_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Human role names used in the invite email body (matches the console copy). */
const INVITE_ROLE_LABELS: Record<WorkspaceRoleName, string> = {
  OWNER: 'owner',
  ADMIN: 'finance admin',
  DEVELOPER: 'developer',
  REVIEWER: 'reviewer',
};

/**
 * What each role can do, for the invite email. Derived from ROLE_PERMISSIONS
 * (workspace-permissions.ts); keep them in step when permissions change.
 */
const INVITE_ROLE_SUMMARIES: Record<WorkspaceRoleName, string> = {
  OWNER: 'Full access, including members and workspace settings.',
  ADMIN: 'Set spending policies, approve payments and manage providers.',
  DEVELOPER: 'Run test payments and connect services.',
  REVIEWER: 'View agents, policies, approvals and payments.',
};

export type MembershipView = {
  id: string;
  workspaceId: string;
  userSubject: string | null;
  email: string | null;
  role: WorkspaceRoleName;
  status: MembershipStatus;
  createdAt: Date;
};

export type AddedMembershipView = MembershipView & {
  /** Present only when an email was supplied on creation. */
  inviteEmail?: InviteEmailOutcome;
};

export type WorkspaceSummary = {
  id: string;
  name: string;
  role: WorkspaceRoleName;
};

export type WorkspaceQuota = {
  owned: number;
  limit: number;
};

@Injectable()
export class MembershipsService {
  private readonly logger = new Logger(MembershipsService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(WORKSPACE_ACCESS) private readonly workspaceAccess: WorkspaceAccess,
    @Inject(INVITE_NOTIFIER) private readonly inviteNotifier: InviteNotifier,
    @Optional()
    @Inject(WORKSPACE_LIMIT_PER_OWNER)
    private readonly workspaceLimit: number = DEFAULT_WORKSPACE_LIMIT_PER_OWNER,
    @Optional()
    @Inject(CHAIN_SYNC_PORT)
    private readonly chainSync?: ChainSyncPort,
  ) {}

  async createWorkspace(input: {
    userSubject: string;
    email?: string;
    name: string;
  }): Promise<WorkspaceSummary> {
    const name = input.name.trim();
    if (!name) {
      throw new AppError(
        ErrorCodes.MEMBERSHIP_INVALID,
        'Workspace name is required',
        400,
      );
    }

    const email =
      typeof input.email === 'string' && input.email.trim()
        ? normalizeEmail(input.email)
        : null;

    const created = await this.prisma.$transaction(async (tx) => {
      // One person's creates run one at a time, so two quick clicks cannot both pass the count.
      const lockKey = `workspace-create:${input.userSubject}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;
      const owned = await tx.workspaceMembership.count({
        where: { userSubject: input.userSubject, role: WorkspaceRoles.OWNER },
      });
      if (owned >= this.workspaceLimit) {
        throw new AppError(
          ErrorCodes.WORKSPACE_LIMIT_REACHED,
          workspaceLimitMessage(owned),
          409,
        );
      }

      const duplicate = await tx.workspaceMembership.findFirst({
        where: {
          userSubject: input.userSubject,
          workspace: { name: { equals: name, mode: 'insensitive' } },
        },
        select: { id: true },
      });
      if (duplicate) {
        throw new AppError(
          ErrorCodes.WORKSPACE_NAME_TAKEN,
          `You already have a workspace named "${name}".`,
          409,
        );
      }

      const workspace = await tx.workspace.create({
        data: { name },
      });
      await tx.workspaceMembership.create({
        data: {
          workspaceId: workspace.id,
          userSubject: input.userSubject,
          email,
          role: WorkspaceRoles.OWNER,
        },
      });
      return workspace;
    });

    return {
      id: created.id,
      name: created.name,
      role: WorkspaceRoles.OWNER,
    };
  }

  async renameWorkspace(input: {
    workspaceId: string;
    actorSubject: string;
    name: string;
  }): Promise<WorkspaceSummary> {
    await this.workspaceAccess.assertCan(
      input.actorSubject,
      input.workspaceId,
      WorkspacePermissions.MEMBERS_WRITE,
    );

    const name = input.name.trim();
    if (!name) {
      throw new AppError(
        ErrorCodes.MEMBERSHIP_INVALID,
        'Workspace name is required',
        400,
      );
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const lockKey = `workspace-create:${input.actorSubject}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;

      const duplicate = await tx.workspaceMembership.findFirst({
        where: {
          userSubject: input.actorSubject,
          workspaceId: { not: input.workspaceId },
          workspace: { name: { equals: name, mode: 'insensitive' } },
        },
        select: { id: true },
      });
      if (duplicate) {
        throw new AppError(
          ErrorCodes.WORKSPACE_NAME_TAKEN,
          `You already have a workspace named "${name}".`,
          409,
        );
      }

      return tx.workspace.update({
        where: { id: input.workspaceId },
        data: { name },
      });
    });

    return {
      id: updated.id,
      name: updated.name,
      role: WorkspaceRoles.OWNER,
    };
  }

  async deleteWorkspace(input: {
    workspaceId: string;
    actorSubject: string;
  }): Promise<void> {
    await this.workspaceAccess.assertCan(
      input.actorSubject,
      input.workspaceId,
      WorkspacePermissions.MEMBERS_WRITE,
    );

    const agentCount = await this.prisma.agent.count({
      where: { workspaceId: input.workspaceId },
    });
    if (agentCount > 0) {
      throw new AppError(
        ErrorCodes.WORKSPACE_NOT_EMPTY,
        'Cannot delete a workspace that still has agents. Remove or revoke all agents first.',
        409,
      );
    }

    await this.prisma.workspace.delete({
      where: { id: input.workspaceId },
    });
  }

  /** Workspaces the caller owns (invited memberships do not count) and the limit. */
  async workspaceQuota(input: {
    userSubject: string;
  }): Promise<WorkspaceQuota> {
    const owned = await this.prisma.workspaceMembership.count({
      where: { userSubject: input.userSubject, role: WorkspaceRoles.OWNER },
    });
    return { owned, limit: this.workspaceLimit };
  }

  async listMyWorkspaces(input: {
    userSubject: string;
    email?: string;
  }): Promise<WorkspaceSummary[]> {
    await this.bindPendingByEmail(input);

    const rows = await this.prisma.workspaceMembership.findMany({
      where: { userSubject: input.userSubject },
      include: { workspace: { select: { id: true, name: true } } },
      orderBy: { createdAt: 'asc' },
    });

    return rows
      .filter((row) => !isPendingSubject(row.userSubject))
      .map((row) => ({
        id: row.workspace.id,
        name: row.workspace.name,
        role: row.role as WorkspaceRoleName,
      }));
  }

  async listMembers(
    workspaceId: string,
    userSubject: string,
  ): Promise<MembershipView[]> {
    await this.workspaceAccess.assertCan(
      userSubject,
      workspaceId,
      WorkspacePermissions.MEMBERS_READ,
    );

    const rows = await this.prisma.workspaceMembership.findMany({
      where: { workspaceId },
      orderBy: { createdAt: 'asc' },
    });

    return rows.map(toView);
  }

  async addMember(input: {
    workspaceId: string;
    actorSubject: string;
    email: string;
    role: WorkspaceRoleName;
  }): Promise<AddedMembershipView> {
    await this.workspaceAccess.assertCan(
      input.actorSubject,
      input.workspaceId,
      WorkspacePermissions.MEMBERS_WRITE,
    );

    if (!Object.values(WorkspaceRoles).includes(input.role)) {
      throw new AppError(
        ErrorCodes.MEMBERSHIP_INVALID,
        'Unknown workspace role',
        400,
      );
    }

    const emailRaw = input.email?.trim();
    if (!emailRaw) {
      throw new AppError(
        ErrorCodes.MEMBERSHIP_INVALID,
        'Email is required',
        400,
      );
    }
    const email = normalizeEmail(emailRaw);
    // Never accept a caller-supplied subject: the real IdP subject is bound
    // on first login by bindPendingByEmail.
    const userSubject = pendingSubjectForEmail(email);

    const conflict = await this.prisma.workspaceMembership.findFirst({
      where: {
        workspaceId: input.workspaceId,
        OR: [{ userSubject }, { email }],
      },
    });
    if (conflict) {
      throw new AppError(
        ErrorCodes.MEMBERSHIP_CONFLICT,
        'Member already exists in this workspace',
        409,
      );
    }

    let view: MembershipView;
    try {
      const row = await this.prisma.workspaceMembership.create({
        data: {
          workspaceId: input.workspaceId,
          userSubject,
          email,
          role: input.role,
        },
      });
      view = toView(row);
    } catch {
      throw new AppError(
        ErrorCodes.MEMBERSHIP_CONFLICT,
        'Member already exists in this workspace',
        409,
      );
    }

    return { ...view, inviteEmail: await this.sendInvite(view, email) };
  }

  /**
   * Best-effort invite email, sent only after the membership is committed.
   * Adapters report `failed` instead of throwing, so a provider outage never
   * rolls back or hides a successful add; the owner can share the invite
   * manually when the outcome is not `sent`.
   */
  private async sendInvite(
    view: MembershipView,
    email: string,
  ): Promise<InviteEmailOutcome> {
    const outcome = await this.deliverInvite(view, email);
    // Workspace and outcome only: the recipient address is never logged.
    this.logger.log(
      JSON.stringify({
        event: 'membership.invite_email',
        workspaceId: view.workspaceId,
        outcome,
      }),
    );
    return outcome;
  }

  private async deliverInvite(
    view: MembershipView,
    email: string,
  ): Promise<InviteEmailOutcome> {
    // The new row is already committed, so it is included in this count.
    const recentInvites = await this.prisma.workspaceMembership.count({
      where: {
        workspaceId: view.workspaceId,
        email: { not: null },
        createdAt: { gte: new Date(Date.now() - INVITE_EMAIL_WINDOW_MS) },
      },
    });
    if (recentInvites > INVITE_EMAIL_CAP_PER_WINDOW) return 'skipped';

    const workspace = await this.prisma.workspace.findUnique({
      where: { id: view.workspaceId },
      select: { name: true },
    });
    if (!workspace) {
      throw new AppError(
        ErrorCodes.MEMBERSHIP_NOT_FOUND,
        'Workspace not found',
        404,
      );
    }
    return this.inviteNotifier.send({
      to: email,
      workspaceName: workspace.name,
      roleLabel: INVITE_ROLE_LABELS[view.role],
      roleSummary: INVITE_ROLE_SUMMARIES[view.role],
    });
  }

  async updateMemberRole(input: {
    workspaceId: string;
    actorSubject: string;
    membershipId: string;
    role: WorkspaceRoleName;
  }): Promise<MembershipView> {
    await this.workspaceAccess.assertCan(
      input.actorSubject,
      input.workspaceId,
      WorkspacePermissions.MEMBERS_WRITE,
    );

    if (!Object.values(WorkspaceRoles).includes(input.role)) {
      throw new AppError(
        ErrorCodes.MEMBERSHIP_INVALID,
        'Unknown workspace role',
        400,
      );
    }

    const row = await this.requireMembership(
      input.workspaceId,
      input.membershipId,
    );

    if (
      row.role === WorkspaceRoles.OWNER &&
      input.role !== WorkspaceRoles.OWNER &&
      !isPendingSubject(row.userSubject)
    ) {
      await this.assertNotLastActiveOwner(input.workspaceId, row.id);
    }

    const updated = await this.prisma.workspaceMembership.update({
      where: { id: row.id },
      data: { role: input.role },
    });

    const hadDecide = roleAllows(
      row.role as WorkspaceRoleName,
      WorkspacePermissions.APPROVALS_DECIDE,
    );
    const hasDecide = roleAllows(
      input.role,
      WorkspacePermissions.APPROVALS_DECIDE,
    );
    if (hadDecide !== hasDecide && !isPendingSubject(row.userSubject)) {
      await this.syncMemberApproverIfLinked(
        input.workspaceId,
        row.userSubject,
        hasDecide,
      );
    }

    return toView(updated);
  }

  async removeMember(input: {
    workspaceId: string;
    actorSubject: string;
    membershipId: string;
  }): Promise<void> {
    await this.workspaceAccess.assertCan(
      input.actorSubject,
      input.workspaceId,
      WorkspacePermissions.MEMBERS_WRITE,
    );

    const row = await this.requireMembership(
      input.workspaceId,
      input.membershipId,
    );

    if (
      row.role === WorkspaceRoles.OWNER &&
      !isPendingSubject(row.userSubject)
    ) {
      await this.assertNotLastActiveOwner(input.workspaceId, row.id);
    }

    await this.prisma.workspaceMembership.delete({ where: { id: row.id } });

    if (
      roleAllows(
        row.role as WorkspaceRoleName,
        WorkspacePermissions.APPROVALS_DECIDE,
      ) &&
      !isPendingSubject(row.userSubject)
    ) {
      await this.syncMemberApproverIfLinked(
        input.workspaceId,
        row.userSubject,
        false,
      );
    }
  }

  private async syncMemberApproverIfLinked(
    workspaceId: string,
    userSubject: string,
    intendedActive: boolean,
  ): Promise<void> {
    if (!this.chainSync) {
      return;
    }
    const wallet = await this.prisma.userWallet?.findUnique({
      where: { userSubject },
      select: { address: true },
    });
    if (!wallet) {
      return;
    }
    await this.chainSync.enqueueSetWorkspaceApprover({
      workspaceId,
      userSubject,
      approverAddress: wallet.address,
      intendedActive,
    });
  }

  async resendInvite(input: {
    workspaceId: string;
    actorSubject: string;
    membershipId: string;
  }): Promise<AddedMembershipView> {
    await this.workspaceAccess.assertCan(
      input.actorSubject,
      input.workspaceId,
      WorkspacePermissions.MEMBERS_WRITE,
    );

    const row = await this.requireMembership(
      input.workspaceId,
      input.membershipId,
    );
    if (!isPendingSubject(row.userSubject) || !row.email) {
      throw new AppError(
        ErrorCodes.MEMBERSHIP_INVALID,
        'Only pending email invites can be resent',
        400,
      );
    }

    const view = toView(row);
    return { ...view, inviteEmail: await this.sendInvite(view, row.email) };
  }

  private async bindPendingByEmail(input: {
    userSubject: string;
    email?: string;
  }): Promise<void> {
    if (!input.email?.trim()) return;
    const email = normalizeEmail(input.email);
    const pending = pendingSubjectForEmail(email);

    const matches = await this.prisma.workspaceMembership.findMany({
      where: {
        OR: [{ userSubject: pending }, { email, userSubject: pending }],
      },
    });

    for (const row of matches) {
      const existing = await this.prisma.workspaceMembership.findUnique({
        where: {
          workspaceId_userSubject: {
            workspaceId: row.workspaceId,
            userSubject: input.userSubject,
          },
        },
      });
      if (existing) {
        await this.prisma.workspaceMembership.delete({ where: { id: row.id } });
        continue;
      }
      await this.prisma.workspaceMembership.update({
        where: { id: row.id },
        data: {
          userSubject: input.userSubject,
          email,
        },
      });
    }
  }

  private async requireMembership(workspaceId: string, membershipId: string) {
    const row = await this.prisma.workspaceMembership.findFirst({
      where: { id: membershipId, workspaceId },
    });
    if (!row) {
      throw new AppError(
        ErrorCodes.MEMBERSHIP_NOT_FOUND,
        'Membership not found',
        404,
      );
    }
    return row;
  }

  private async assertNotLastActiveOwner(
    workspaceId: string,
    membershipId: string,
  ): Promise<void> {
    const owners = await this.prisma.workspaceMembership.findMany({
      where: {
        workspaceId,
        role: WorkspaceRoles.OWNER,
      },
    });
    const activeOwners = owners.filter(
      (row) => !isPendingSubject(row.userSubject),
    );
    if (
      activeOwners.length <= 1 &&
      activeOwners.some((row) => row.id === membershipId)
    ) {
      throw new AppError(
        ErrorCodes.MEMBERSHIP_LAST_OWNER,
        'Cannot remove or demote the last workspace owner',
        409,
      );
    }
  }
}

function toView(row: {
  id: string;
  workspaceId: string;
  userSubject: string;
  email: string | null;
  role: string;
  createdAt: Date;
}): MembershipView {
  const pending = isPendingSubject(row.userSubject);
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    userSubject: pending ? null : row.userSubject,
    email: row.email,
    role: row.role as WorkspaceRoleName,
    status: pending ? 'pending' : 'active',
    createdAt: row.createdAt,
  };
}
