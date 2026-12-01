import { ApiProperty } from '@nestjs/swagger';
import { IsEnum } from 'class-validator';
import {
  WorkspaceRoles,
  type WorkspaceRoleName,
} from '../../identity/workspace-permissions';

export class UpdateMemberDto {
  @ApiProperty({ enum: Object.values(WorkspaceRoles), example: 'ADMIN' })
  @IsEnum(WorkspaceRoles)
  role!: WorkspaceRoleName;
}
