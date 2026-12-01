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
    memberships: ReadonlyArray<{
      userSubject: string;
      role: WorkspaceRoleName;
    }>;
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

    await this.ensureDemoCatalog();

    return {
      workspaceId: DEMO_WORKSPACE_ID,
      userSubject: DEMO_USER_SUBJECT,
      memberships: DEMO_MEMBERSHIPS,
    };
  }

  /**
   * Local OIDC smoke: ensure ws_demo exists and grant the authenticated subject OWNER.
   * Idempotent. Not for production (controller enforces NODE_ENV).
   */
  async claimDemoWorkspaceForSubject(userSubject: string): Promise<{
    workspaceId: string;
    userSubject: string;
    role: WorkspaceRoleName;
  }> {
    const subject = userSubject.trim();
    if (!subject) {
      throw new Error('userSubject is required');
    }

    await this.ensureDemoWorkspace();

    await this.prisma.workspaceMembership.upsert({
      where: {
        workspaceId_userSubject: {
          workspaceId: DEMO_WORKSPACE_ID,
          userSubject: subject,
        },
      },
      create: {
        workspaceId: DEMO_WORKSPACE_ID,
        userSubject: subject,
        role: WorkspaceRoles.OWNER,
      },
      update: {
        role: WorkspaceRoles.OWNER,
      },
    });

    return {
      workspaceId: DEMO_WORKSPACE_ID,
      userSubject: subject,
      role: WorkspaceRoles.OWNER,
    };
  }

  /** Idempotent demo provider + paid service used as preflight providerId. */
  private async ensureDemoCatalog(): Promise<void> {
    const existing = await this.prisma.paidService.findUnique({
      where: {
        workspaceId_externalKey: {
          workspaceId: DEMO_WORKSPACE_ID,
          externalKey: 'prov_demo',
        },
      },
    });
    if (existing) {
      return;
    }

    const provider = await this.prisma.provider.create({
      data: {
        workspaceId: DEMO_WORKSPACE_ID,
        name: 'Acme Data',
        verified: true,
      },
    });

    await this.prisma.paidService.create({
      data: {
        workspaceId: DEMO_WORKSPACE_ID,
        providerId: provider.id,
        externalKey: 'prov_demo',
        name: 'Market snapshot',
        payTo: '0x00000000000000000000000000000000000000a1',
        network: 'eip155:84532',
        category: 'data',
      },
    });
  }
}
