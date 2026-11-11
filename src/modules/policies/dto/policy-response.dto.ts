import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { PolicyRecord } from '../domain/policy';
import { PolicyStatuses, type PolicyStatus } from '../domain/policy';
import type { PolicyRules } from '../domain/policy-rules';
import { PolicyRulesDto } from './create-policy.dto';

export class PolicyResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  agentId!: string;

  @ApiProperty()
  workspaceId!: string;

  @ApiProperty()
  version!: number;

  @ApiProperty({ enum: Object.values(PolicyStatuses) })
  status!: PolicyStatus;

  @ApiProperty({ type: PolicyRulesDto })
  rules!: PolicyRules;

  @ApiProperty({ description: 'SHA-256 hex of canonical policy JSON' })
  policyHash!: string;

  @ApiPropertyOptional({ nullable: true })
  supersedesPolicyId!: string | null;

  @ApiPropertyOptional({ nullable: true })
  activeFrom!: string | null;

  @ApiPropertyOptional({ nullable: true })
  expiresAt!: string | null;

  @ApiProperty()
  createdBySubject!: string;

  @ApiProperty()
  createdAt!: string;
}

export function toPolicyResponse(policy: PolicyRecord): PolicyResponseDto {
  return {
    id: policy.id,
    agentId: policy.agentId,
    workspaceId: policy.workspaceId,
    version: policy.version,
    status: policy.status,
    rules: policy.rules,
    policyHash: policy.policyHash,
    supersedesPolicyId: policy.supersedesPolicyId,
    activeFrom: policy.activeFrom?.toISOString() ?? null,
    expiresAt: policy.expiresAt?.toISOString() ?? null,
    createdBySubject: policy.createdBySubject,
    createdAt: policy.createdAt.toISOString(),
  };
}
