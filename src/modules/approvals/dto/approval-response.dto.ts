import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { ApprovalRecord } from '../domain/approval';
import {
  ApprovalStatuses,
  type ApprovalStatus,
} from '../domain/approval-status';

export class ApprovalResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  workspaceId!: string;

  @ApiProperty()
  agentId!: string;

  @ApiProperty()
  paymentRequestId!: string;

  @ApiProperty()
  policyDecisionId!: string;

  @ApiProperty()
  amountBaseUnits!: string;

  @ApiProperty()
  asset!: string;

  @ApiProperty()
  network!: string;

  @ApiProperty()
  providerId!: string;

  @ApiPropertyOptional({ nullable: true })
  category!: string | null;

  @ApiProperty({ type: [String] })
  reasonCodes!: string[];

  @ApiProperty()
  policyVersion!: number;

  @ApiProperty()
  policyHash!: string;

  @ApiProperty({ enum: Object.values(ApprovalStatuses) })
  status!: ApprovalStatus;

  @ApiProperty()
  expiresAt!: string;

  @ApiPropertyOptional({ nullable: true })
  decidedBySubject!: string | null;

  @ApiPropertyOptional({ nullable: true })
  decidedAt!: string | null;

  @ApiPropertyOptional({ nullable: true })
  decisionNote!: string | null;

  @ApiProperty()
  createdAt!: string;
}

export function toApprovalResponse(row: ApprovalRecord): ApprovalResponseDto {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    agentId: row.agentId,
    paymentRequestId: row.paymentRequestId,
    policyDecisionId: row.policyDecisionId,
    amountBaseUnits: row.amountBaseUnits,
    asset: row.asset,
    network: row.network,
    providerId: row.providerId,
    category: row.category,
    reasonCodes: [...row.reasonCodes],
    policyVersion: row.policyVersion,
    policyHash: row.policyHash,
    status: row.status,
    expiresAt: row.expiresAt.toISOString(),
    decidedBySubject: row.decidedBySubject,
    decidedAt: row.decidedAt?.toISOString() ?? null,
    decisionNote: row.decisionNote,
    createdAt: row.createdAt.toISOString(),
  };
}
