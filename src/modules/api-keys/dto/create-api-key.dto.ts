import { ApiProperty } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { API_KEY_GRANTABLE_PERMISSIONS } from '../../identity/api-key-principal';

export class CreateApiKeyDto {
  @ApiProperty({ example: 'Trading bot production key' })
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name!: string;

  @ApiProperty({
    example: 'agent_123',
    required: false,
    nullable: true,
    type: String,
    description:
      'When set, the key may only preflight and settle for this agent.',
  })
  @IsOptional()
  @IsString()
  agentId?: string | null;

  @ApiProperty({
    enum: [...API_KEY_GRANTABLE_PERMISSIONS],
    isArray: true,
    example: ['preflight:run', 'payments:execute'],
    description:
      'Permissions the key carries. The creator must hold each one. Human-only permissions cannot be granted.',
  })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(API_KEY_GRANTABLE_PERMISSIONS.length)
  @ArrayUnique()
  @IsIn([...API_KEY_GRANTABLE_PERMISSIONS], { each: true })
  scopes!: string[];
}

export class ApiKeySummaryDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ nullable: true, type: String })
  agentId!: string | null;

  @ApiProperty({ enum: [...API_KEY_GRANTABLE_PERMISSIONS], isArray: true })
  scopes!: string[];

  @ApiProperty({ example: 'agk_live_a1b2c3d' })
  keyPrefix!: string;

  @ApiProperty()
  createdAt!: string;

  @ApiProperty({ nullable: true, type: String })
  lastUsedAt!: string | null;

  @ApiProperty({ nullable: true, type: String })
  revokedAt!: string | null;
}

export class CreatedApiKeyDto extends ApiKeySummaryDto {
  @ApiProperty({
    description:
      'Full secret key. Shown once at creation and never persisted in plaintext.',
  })
  secretKey!: string;
}
