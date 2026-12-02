import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import {
  WorkspaceRoles,
  type WorkspaceRoleName,
} from '../../identity/workspace-permissions';

export class AddMemberDto {
  @ApiPropertyOptional({ example: 'ada@example.com' })
  @IsOptional()
  @IsString()
  @MinLength(3)
  @MaxLength(320)
  email?: string;

  @ApiPropertyOptional({ example: 'auth0|abc123' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(256)
  userSubject?: string;

  @ApiProperty({ enum: Object.values(WorkspaceRoles), example: 'DEVELOPER' })
  @IsEnum(WorkspaceRoles)
  role!: WorkspaceRoleName;
}
