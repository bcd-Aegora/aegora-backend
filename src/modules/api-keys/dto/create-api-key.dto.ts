import { ApiProperty } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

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
  })
  @IsOptional()
  @IsString()
  agentId?: string | null;
}

export class ApiKeySummaryDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ nullable: true, type: String })
  agentId!: string | null;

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
