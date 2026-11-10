import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/database/prisma.service';

export const DEMO_WORKSPACE_ID = 'ws_demo';
export const DEMO_USER_SUBJECT = 'user_demo';

@Injectable()
export class DevBootstrapService {
  constructor(private readonly prisma: PrismaService) {}

  async ensureDemoWorkspace(): Promise<{
    workspaceId: string;
    userSubject: string;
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

    await this.prisma.workspaceMembership.upsert({
      where: {
        workspaceId_userSubject: {
          workspaceId: DEMO_WORKSPACE_ID,
          userSubject: DEMO_USER_SUBJECT,
        },
      },
      create: {
        workspaceId: DEMO_WORKSPACE_ID,
        userSubject: DEMO_USER_SUBJECT,
        role: 'OWNER',
      },
      update: {
        role: 'OWNER',
      },
    });

    return {
      workspaceId: DEMO_WORKSPACE_ID,
      userSubject: DEMO_USER_SUBJECT,
    };
  }
}
