import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Decisions, type Decision } from '../../policies/domain/decision';
import type { PreflightResult } from '../domain/preflight-result';

export class PreflightResponseDto {
  @ApiProperty()
  requestId!: string;

  @ApiProperty()
  decisionId!: string;

  @ApiProperty({ enum: Object.values(Decisions) })
  decision!: Decision;

  @ApiProperty({ type: [String] })
  reasonCodes!: string[];

  @ApiProperty()
  policyId!: string;

  @ApiProperty()
  policyVersion!: number;

  @ApiProperty()
  policyHash!: string;

  @ApiPropertyOptional({ nullable: true })
  approvalId!: string | null;

  @ApiProperty()
  evaluatedAt!: string;

  @ApiPropertyOptional({ nullable: true })
  correlationId!: string | null;
}

export function toPreflightResponse(
  result: PreflightResult,
): PreflightResponseDto {
  return {
    requestId: result.requestId,
    decisionId: result.decisionId,
    decision: result.decision,
    reasonCodes: [...result.reasonCodes],
    policyId: result.policyId,
    policyVersion: result.policyVersion,
    policyHash: result.policyHash,
    approvalId: result.approvalId,
    evaluatedAt: result.evaluatedAt,
    correlationId: result.correlationId,
  };
}
