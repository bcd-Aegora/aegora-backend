import { ApiProperty } from '@nestjs/swagger';
import { Equals, IsInt, IsString, Matches, Min } from 'class-validator';

export class ReconcilePolicyDto {
  @IsString()
  policyId!: string;

  @IsInt()
  @Min(1)
  policyVersion!: number;

  @IsString()
  @Matches(/^(0x)?[0-9a-fA-F]{64}$/)
  policyHash!: string;

  @Equals(true)
  confirm!: true;
}

export class PolicyReconciliationPreviewDto {
  @ApiProperty()
  agentId!: string;

  @ApiProperty()
  policyId!: string;

  @ApiProperty()
  policyVersion!: number;

  @ApiProperty()
  policyHash!: string;

  @ApiProperty({ nullable: true })
  chainId!: number | null;

  @ApiProperty({ nullable: true })
  registryAddress!: string | null;

  @ApiProperty({ nullable: true })
  asset!: string | null;

  @ApiProperty()
  expectedHardLimitBaseUnits!: string;

  @ApiProperty()
  expectedAutonomousLimitBaseUnits!: string;

  @ApiProperty({ nullable: true })
  currentLimitsConfigured!: boolean | null;

  @ApiProperty({ nullable: true })
  currentHardLimitBaseUnits!: string | null;

  @ApiProperty({ nullable: true })
  currentAutonomousLimitBaseUnits!: string | null;

  @ApiProperty({ nullable: true })
  anchorExists!: boolean | null;

  @ApiProperty({ nullable: true })
  anchorVersion!: string | null;

  @ApiProperty({ nullable: true })
  anchorPolicyHash!: string | null;

  @ApiProperty({ nullable: true })
  anchorRevoked!: boolean | null;

  @ApiProperty({ enum: ['READY', 'ALREADY_MATCHED', 'BLOCKED'] })
  disposition!: 'READY' | 'ALREADY_MATCHED' | 'BLOCKED';

  @ApiProperty({ nullable: true })
  reason!: string | null;
}

export class PolicyReconciliationResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  agentId!: string;

  @ApiProperty()
  policyId!: string;

  @ApiProperty()
  policyVersion!: number;

  @ApiProperty({ nullable: true })
  chainId!: number | null;

  @ApiProperty({ nullable: true })
  registryAddress!: string | null;

  @ApiProperty({ nullable: true })
  asset!: string | null;

  @ApiProperty()
  expectedHardLimitBaseUnits!: string;

  @ApiProperty()
  expectedAutonomousLimitBaseUnits!: string;

  @ApiProperty({ nullable: true })
  currentLimitsConfigured!: boolean | null;

  @ApiProperty({ nullable: true })
  currentHardLimitBaseUnits!: string | null;

  @ApiProperty({ nullable: true })
  currentAutonomousLimitBaseUnits!: string | null;

  @ApiProperty({
    enum: ['PENDING', 'SUCCEEDED', 'FAILED', 'BLOCKED', 'UNCERTAIN'],
  })
  status!: 'PENDING' | 'SUCCEEDED' | 'FAILED' | 'BLOCKED' | 'UNCERTAIN';

  @ApiProperty({ nullable: true })
  limitsTxHash!: string | null;

  @ApiProperty({
    enum: [
      'NOT_STARTED',
      'NOT_REQUIRED',
      'PENDING',
      'CONFIRMED',
      'FAILED',
      'UNCERTAIN',
    ],
  })
  limitsTransactionStatus!:
    | 'NOT_STARTED'
    | 'NOT_REQUIRED'
    | 'PENDING'
    | 'CONFIRMED'
    | 'FAILED'
    | 'UNCERTAIN';

  @ApiProperty({ enum: ['NOT_RUN', 'VERIFIED', 'FAILED'] })
  verificationStatus!: 'NOT_RUN' | 'VERIFIED' | 'FAILED';

  @ApiProperty({ nullable: true })
  verifiedAt!: string | null;

  @ApiProperty({ nullable: true })
  errorDetails!: string | null;
}
