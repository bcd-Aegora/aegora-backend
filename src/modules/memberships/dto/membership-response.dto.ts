import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  WorkspaceRoles,
  type WorkspaceRoleName,
} from '../../identity/workspace-permissions';
import type {
  MembershipView,
  WorkspaceQuota,
  WorkspaceSummary,
} from '../memberships.service';

export class WorkspaceSummaryDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ enum: Object.values(WorkspaceRoles) })
  role!: WorkspaceRoleName;
}

export class WorkspaceQuotaDto {
  @ApiProperty({ description: 'Workspaces the caller owns' })
  owned!: number;

  @ApiProperty({ description: 'Most workspaces one person may own' })
  limit!: number;
}

export function toWorkspaceQuotaDto(quota: WorkspaceQuota): WorkspaceQuotaDto {
  return { owned: quota.owned, limit: quota.limit };
}

export class MembershipResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  workspaceId!: string;

  @ApiPropertyOptional({ nullable: true, type: String })
  userSubject!: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  email!: string | null;

  @ApiProperty({ enum: Object.values(WorkspaceRoles) })
  role!: WorkspaceRoleName;

  @ApiProperty({ enum: ['pending', 'active'] })
  status!: 'pending' | 'active';

  @ApiProperty()
  createdAt!: string;
}

export function toWorkspaceSummaryDto(
  row: WorkspaceSummary,
): WorkspaceSummaryDto {
  return {
    id: row.id,
    name: row.name,
    role: row.role,
  };
}

export function toMembershipResponseDto(
  row: MembershipView,
): MembershipResponseDto {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    userSubject: row.userSubject,
    email: row.email,
    role: row.role,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
  };
}
