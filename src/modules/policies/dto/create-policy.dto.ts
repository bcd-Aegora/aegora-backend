import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Min,
  ValidateNested,
} from 'class-validator';

const NON_NEGATIVE_INT_STRING = /^\d+$/;

export class PolicyRulesDto {
  @ApiProperty({
    example: '1000000',
    description: 'Integer base units as string',
  })
  @IsString()
  @Matches(NON_NEGATIVE_INT_STRING)
  dailyBudgetBaseUnits!: string;

  @ApiProperty({
    example: '20000000',
    nullable: true,
    type: String,
    description: 'Integer base units as string; null when unset',
  })
  @IsOptional()
  @IsString()
  @Matches(NON_NEGATIVE_INT_STRING)
  monthlyBudgetBaseUnits?: string | null;

  @ApiProperty({ example: '250000' })
  @IsString()
  @Matches(NON_NEGATIVE_INT_STRING)
  perTransactionMaxBaseUnits!: string;

  @ApiProperty({ example: '100000' })
  @IsString()
  @Matches(NON_NEGATIVE_INT_STRING)
  approvalThresholdBaseUnits!: string;

  @ApiProperty({ type: [String], example: ['USDC'] })
  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  allowedAssets!: string[];

  @ApiProperty({ type: [String], example: ['eip155:84532'] })
  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  allowedNetworks!: string[];

  @ApiProperty({ type: [String], default: [] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  providerAllowlist?: string[];

  @ApiProperty({ type: [String], default: [] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  providerDenylist?: string[];

  @ApiProperty({ type: [String], default: [] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  allowedCategories?: string[];

  @ApiProperty({ example: 20, nullable: true, type: Number })
  @IsOptional()
  @IsInt()
  @Min(1)
  velocityLimitPerHour?: number | null;

  @ApiProperty({
    example: '2026-11-10T00:00:00.000Z',
    nullable: true,
    type: String,
  })
  @IsOptional()
  @IsString()
  activeFrom?: string | null;

  @ApiProperty({
    example: '2027-11-10T00:00:00.000Z',
    nullable: true,
    type: String,
  })
  @IsOptional()
  @IsString()
  expiresAt?: string | null;
}

export class CreatePolicyDto {
  @ApiProperty({ type: PolicyRulesDto })
  @ValidateNested()
  @Type(() => PolicyRulesDto)
  rules!: PolicyRulesDto;
}
