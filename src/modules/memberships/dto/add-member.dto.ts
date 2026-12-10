import { ApiProperty } from '@nestjs/swagger';
import {
  IsEmail,
  IsEnum,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import {
  WorkspaceRoles,
  type WorkspaceRoleName,
} from '../../identity/workspace-permissions';

/**
 * Invite a member by email. The membership stays pending until the invitee
 * logs in and the IdP-verified subject is bound to it. There is deliberately
 * no free-text subject field: an unverified subject would grant access
 * immediately to whoever owns it.
 */
export class AddMemberDto {
  @ApiProperty({ example: 'ada@example.com' })
  @IsString()
  @IsEmail()
  @MinLength(3)
  @MaxLength(320)
  email!: string;

  @ApiProperty({ enum: Object.values(WorkspaceRoles), example: 'DEVELOPER' })
  @IsEnum(WorkspaceRoles)
  role!: WorkspaceRoleName;
}
