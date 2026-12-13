import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import {
  roleAllows,
  WorkspacePermissions,
  WorkspaceRoles,
} from '../../identity/workspace-permissions';
import { isPendingSubject } from '../../memberships/pending-subject';
import type { ApproverDirectory } from '../ports/approver-directory.port';

@Injectable()
export class PrismaApproverDirectory implements ApproverDirectory {
  constructor(private readonly prisma: PrismaService) {}

  async approverEmails(workspaceId: string): Promise<string[]> {
    const roles = Object.values(WorkspaceRoles).filter((role) =>
      roleAllows(role, WorkspacePermissions.APPROVALS_DECIDE),
    );
    const rows = await this.prisma.workspaceMembership.findMany({
      where: { workspaceId, role: { in: roles }, email: { not: null } },
      orderBy: { createdAt: 'asc' },
      select: { email: true, userSubject: true },
    });
    // A pending invite has not been accepted, so it may not see payment details.
    return rows.flatMap((row) =>
      row.email && !isPendingSubject(row.userSubject) ? [row.email] : [],
    );
  }
}
