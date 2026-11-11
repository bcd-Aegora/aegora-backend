import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import {
  WorkspaceRoles,
  type WorkspaceRoleName,
} from '../identity/workspace-permissions';

export const DEMO_WORKSPACE_ID = 'ws_demo';
export const DEMO_USER_SUBJECT = 'user_demo';

const DEMO_MEMBERSHIPS: ReadonlyArray<{
  userSubject: string;
  role: WorkspaceRoleName;
}> = [
  { userSubject: DEMO_USER_SUBJECT, role: WorkspaceRoles.OWNER },
  { userSubject: 'user_admin', role: WorkspaceRoles.ADMIN },
  { userSubject: 'user_developer', role: WorkspaceRoles.DEVELOPER },
  { userSubject: 'user_reviewer', role: WorkspaceRoles.REVIEWER },
];

@Injectable()
export class DevBootstrapService {
  constructor(private readonly prisma: PrismaService) {}

  async ensureDemoWorkspace(): Promise<{
    workspaceId: string;
    userSubject: string;
    memberships: ReadonlyArray<{ userSubject: string; role: WorkspaceRoleName }>;
  }> {
    await this.prisma.workspace.upsert({
      where: { id: DEMO_WORKSPACE_ID },
      create: {
        id: DEMO_WORKSPACE_ID,
        name: 'Demo workspace',
      },
      update: {
        name: 'Demo workspace',
      },
    });

    for (const membership of DEMO_MEMBERSHIPS) {
      await this.prisma.workspaceMembership.upsert({
        where: {
          workspaceId_userSubject: {
            workspaceId: DEMO_WORKSPACE_ID,
            userSubject: membership.userSubject,
          },
        },
        create: {
          workspaceId: DEMO_WORKSPACE_ID,
          userSubject: membership.userSubject,
          role: membership.role,
        },
        update: {
          role: membership.role,
        },
      });
    }

    return {
      workspaceId: DEMO_WORKSPACE_ID,
      userSubject: DEMO_USER_SUBJECT,
      memberships: DEMO_MEMBERSHIPS,
    };
  }
}
