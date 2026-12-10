import { Inject, Injectable, Optional } from '@nestjs/common';
import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import {
  WORKSPACE_ACCESS,
  type WorkspaceAccess,
} from '../identity/ports/workspace-access.port';
import {
  WorkspacePermissions,
  WorkspaceRoles,
  type WorkspaceRoleName,
} from '../identity/workspace-permissions';
import {
  isPendingSubject,
  normalizeEmail,
  pendingSubjectForEmail,
} from './pending-subject';
import {
  DEFAULT_WORKSPACE_LIMIT_PER_OWNER,
  WORKSPACE_LIMIT_PER_OWNER,
  workspaceLimitMessage,
} from './workspace-limit';

export type MembershipStatus = 'pending' | 'active';

export type MembershipView = {
  id: string;
  workspaceId: string;
  userSubject: string | null;
  email: string | null;
  role: WorkspaceRoleName;
  status: MembershipStatus;
  createdAt: Date;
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
  constructor(
    private readonly prisma: PrismaService,
    @Inject(WORKSPACE_ACCESS) private readonly workspaceAccess: WorkspaceAccess,
    @Optional()
    @Inject(WORKSPACE_LIMIT_PER_OWNER)
    private readonly workspaceLimit: number = DEFAULT_WORKSPACE_LIMIT_PER_OWNER,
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
    email?: string;
    userSubject?: string;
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

    const emailRaw = input.email?.trim();
    const subjectRaw = input.userSubject?.trim();
    if (!emailRaw && !subjectRaw) {
      throw new AppError(
        ErrorCodes.MEMBERSHIP_INVALID,
        'Provide email and/or userSubject',
        400,
      );
    }

    const email = emailRaw ? normalizeEmail(emailRaw) : null;
    let userSubject = subjectRaw || null;

    if (!userSubject && email) {
      userSubject = pendingSubjectForEmail(email);
    }
    if (!userSubject) {
      throw new AppError(
        ErrorCodes.MEMBERSHIP_INVALID,
        'Provide email and/or userSubject',
        400,
      );
    }
    if (isPendingSubject(userSubject) && !email) {
      throw new AppError(
        ErrorCodes.MEMBERSHIP_INVALID,
        'Pending subjects require an email',
        400,
      );
    }

    const conflict = await this.prisma.workspaceMembership.findFirst({
      where: {
        workspaceId: input.workspaceId,
        OR: [
          { userSubject },
          ...(email ? [{ email }] : []),
          ...(email ? [{ userSubject: pendingSubjectForEmail(email) }] : []),
        ],
      },
    });
    if (conflict) {
      throw new AppError(
        ErrorCodes.MEMBERSHIP_CONFLICT,
        'Member already exists in this workspace',
        409,
      );
    }

    try {
      const row = await this.prisma.workspaceMembership.create({
        data: {
          workspaceId: input.workspaceId,
          userSubject,
          email,
          role: input.role,
        },
      });
      return toView(row);
    } catch {
      throw new AppError(
        ErrorCodes.MEMBERSHIP_CONFLICT,
        'Member already exists in this workspace',
        409,
      );
    }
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
