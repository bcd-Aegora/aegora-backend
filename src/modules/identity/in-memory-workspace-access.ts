import { Injectable } from '@nestjs/common';
import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';
import { isApiKeySubject } from './api-key-principal';
import type { WorkspaceAccess } from './ports/workspace-access.port';
import {
  roleAllows,
  type WorkspacePermission,
  type WorkspaceRoleName,
} from './workspace-permissions';

export type InMemoryMembership = {
  workspaceId: string;
  userSubject: string;
  role: WorkspaceRoleName;
};

@Injectable()
export class InMemoryWorkspaceAccess implements WorkspaceAccess {
  private readonly memberships = new Map<string, WorkspaceRoleName>();

  seed(membership: InMemoryMembership): void {
    this.memberships.set(
      key(membership.workspaceId, membership.userSubject),
      membership.role,
    );
  }

  clear(): void {
    this.memberships.clear();
  }

  /** Keys have no store here, so they are denied (fail closed). */
  async assertMember(userSubject: string, workspaceId: string): Promise<void> {
    if (
      isApiKeySubject(userSubject) ||
      !this.memberships.has(key(workspaceId, userSubject))
    ) {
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
    const role = isApiKeySubject(userSubject)
      ? undefined
      : this.memberships.get(key(workspaceId, userSubject));
    if (!role) {
      throw new AppError(
        ErrorCodes.WORKSPACE_ACCESS_DENIED,
        'Caller is not a member of this workspace',
        403,
      );
    }

    if (!roleAllows(role, permission)) {
      throw new AppError(
        ErrorCodes.WORKSPACE_ROLE_DENIED,
        `Role ${role} is not permitted to ${permission}`,
        403,
      );
    }
  }
}

function key(workspaceId: string, userSubject: string): string {
  return `${workspaceId}::${userSubject}`;
}
