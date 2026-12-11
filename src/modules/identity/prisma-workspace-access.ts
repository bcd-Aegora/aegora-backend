import { Injectable } from '@nestjs/common';
import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import {
  apiKeyIdFromSubject,
  assertApiKeyBound,
  assertApiKeyCan,
  type ApiKeyGrant,
} from './api-key-principal';
import type { WorkspaceAccess } from './ports/workspace-access.port';
import {
  roleAllows,
  type WorkspacePermission,
  type WorkspaceRoleName,
} from './workspace-permissions';

@Injectable()
export class PrismaWorkspaceAccess implements WorkspaceAccess {
  constructor(private readonly prisma: PrismaService) {}

  async assertMember(userSubject: string, workspaceId: string): Promise<void> {
    const apiKeyId = apiKeyIdFromSubject(userSubject);
    if (apiKeyId !== null) {
      assertApiKeyBound(await this.findApiKeyGrant(apiKeyId), workspaceId);
      return;
    }

    const membership = await this.prisma.workspaceMembership.findUnique({
      where: {
        workspaceId_userSubject: {
          workspaceId,
          userSubject,
        },
      },
      select: { id: true },
    });

    if (!membership) {
      throw new AppError(
        ErrorCodes.WORKSPACE_ACCESS_DENIED,
        'Caller is not a member of this workspace',
        403,
      );
    }
  }

  async assertCan(
    userSubject: string,
    workspaceId: string,
    permission: WorkspacePermission,
  ): Promise<void> {
    const apiKeyId = apiKeyIdFromSubject(userSubject);
    if (apiKeyId !== null) {
      assertApiKeyCan(
        await this.findApiKeyGrant(apiKeyId),
        workspaceId,
        permission,
      );
      return;
    }

    const membership = await this.prisma.workspaceMembership.findUnique({
      where: {
        workspaceId_userSubject: {
          workspaceId,
          userSubject,
        },
      },
      select: { role: true },
    });

    if (!membership) {
      throw new AppError(
        ErrorCodes.WORKSPACE_ACCESS_DENIED,
        'Caller is not a member of this workspace',
        403,
      );
    }

    const role = membership.role as WorkspaceRoleName;
    if (!roleAllows(role, permission)) {
      throw new AppError(
        ErrorCodes.WORKSPACE_ROLE_DENIED,
        `Role ${role} is not permitted to ${permission}`,
        403,
      );
    }
  }

  /** Read per check, so a revoked or re-scoped key takes effect immediately. */
  private findApiKeyGrant(id: string): Promise<ApiKeyGrant | null> {
    return this.prisma.workspaceApiKey.findUnique({
      where: { id },
      select: { workspaceId: true, scopes: true, revokedAt: true },
    });
  }
}
