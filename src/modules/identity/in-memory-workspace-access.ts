import { Injectable } from '@nestjs/common';
import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';
import type { WorkspaceAccess } from './ports/workspace-access.port';

export type InMemoryMembership = {
  workspaceId: string;
  userSubject: string;
};

@Injectable()
export class InMemoryWorkspaceAccess implements WorkspaceAccess {
  private readonly memberships = new Set<string>();

  seed(membership: InMemoryMembership): void {
    this.memberships.add(key(membership.workspaceId, membership.userSubject));
  }

  clear(): void {
    this.memberships.clear();
  }

  async assertMember(userSubject: string, workspaceId: string): Promise<void> {
    if (!this.memberships.has(key(workspaceId, userSubject))) {
      throw new AppError(
        ErrorCodes.WORKSPACE_ACCESS_DENIED,
        'Caller is not a member of this workspace',
        403,
      );
    }
  }
}

function key(workspaceId: string, userSubject: string): string {
  return `${workspaceId}::${userSubject}`;
}
