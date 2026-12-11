import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Min,
  ValidateNested,
} from 'class-validator';
import { PolicyRulesDto } from './create-policy.dto';

const NON_NEGATIVE_INT_STRING = /^\d+$/;

export class SimulatePolicyRequestDto {
  @ApiProperty({
    example: '150000',
    description: 'Integer base units as string',
  })
  @IsString()
  @Matches(NON_NEGATIVE_INT_STRING)
  amountBaseUnits!: string;

  @ApiProperty({ example: 'USDC' })
  @IsString()
  asset!: string;

  @ApiProperty({ example: 'eip155:84532' })
  @IsString()
  network!: string;

  @ApiProperty({ example: 'prov_demo' })
  @IsString()
  providerId!: string;

  @ApiProperty({
    example: 'market-data',
    nullable: true,
    required: false,
    type: String,
  })
  @IsOptional()
  @IsString()
  category?: string | null;
}

export class SimulatePolicyDto {
  @ApiProperty({ type: PolicyRulesDto })
  @ValidateNested()
  @Type(() => PolicyRulesDto)
  rules!: PolicyRulesDto;

  @ApiProperty({ type: SimulatePolicyRequestDto })
  @ValidateNested()
  @Type(() => SimulatePolicyRequestDto)
  request!: SimulatePolicyRequestDto;

  @ApiProperty({ example: '0', required: false })
  @IsOptional()
  @IsString()
  @Matches(NON_NEGATIVE_INT_STRING)
  spentTodayBaseUnits?: string;

  @ApiProperty({ example: '0', required: false })
  @IsOptional()
  @IsString()
  @Matches(NON_NEGATIVE_INT_STRING)
  spentMonthBaseUnits?: string;

  @ApiProperty({ example: 0, required: false })
  @IsOptional()
  @IsInt()
  @Min(0)
  requestsInLastHour?: number;

  @ApiProperty({ example: true, required: false })
  @IsOptional()
  @IsBoolean()
  providerVerified?: boolean;
}

export class SimulatePolicyResponseDto {
  @ApiProperty({ enum: ['ALLOW', 'REVIEW', 'BLOCK'] })
  decision!: string;

  @ApiProperty({ type: [String] })
  reasonCodes!: string[];

  @ApiProperty()
  policyHash!: string;

  @ApiProperty()
  evaluatedAt!: string;
}
