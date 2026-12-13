import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Decisions, type Decision } from '../../policies/domain/decision';
import type { ProviderTrustSnapshot } from '../../policies/domain/evaluate-policy';
import type { PreflightResult } from '../domain/preflight-result';

export class ProviderTrustEvidenceDto {
  @ApiProperty({
    description:
      'Fail-closed gate: ACTIVE catalog provider with admin verification.',
  })
  verified!: boolean;

  @ApiProperty({
    description:
      'Workspace admin marked this provider verified in the catalog.',
  })
  adminVerified!: boolean;

  @ApiProperty({
    description: 'Successful settlements for this provider/service key.',
  })
  settledCount!: number;

  @ApiProperty({
    description: 'Failed settlements for this provider/service key.',
  })
  failedCount!: number;

  @ApiProperty({
    description:
      'Catalog recipient binding present (non-empty payTo). Not a cryptographic ownership proof.',
  })
  ownershipBound!: boolean;
}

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

  @ApiProperty({ nullable: true, type: String })
  approvalId!: string | null;

  @ApiProperty()
  evaluatedAt!: string;

  @ApiProperty({ nullable: true, type: String })
  correlationId!: string | null;

  @ApiPropertyOptional({
    type: ProviderTrustEvidenceDto,
    nullable: true,
    description:
      'Provider trust evidence profile snapshotted at decision time (null on legacy rows).',
  })
  trustEvidence!: ProviderTrustEvidenceDto | null;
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
    trustEvidence: result.trustEvidence
      ? toTrustEvidenceDto(result.trustEvidence)
      : null,
  };
}

function toTrustEvidenceDto(
  trust: ProviderTrustSnapshot,
): ProviderTrustEvidenceDto {
  return {
    verified: trust.verified,
    adminVerified: trust.adminVerified,
    settledCount: trust.settledCount,
    failedCount: trust.failedCount,
    ownershipBound: trust.ownershipBound,
  };
}
