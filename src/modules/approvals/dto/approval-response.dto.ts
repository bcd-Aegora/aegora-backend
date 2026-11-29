import { ApiProperty } from '@nestjs/swagger';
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

  @ApiProperty({ nullable: true, type: String })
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

  @ApiProperty({ nullable: true, type: String })
  decidedBySubject!: string | null;

  @ApiProperty({ nullable: true, type: String })
  decidedAt!: string | null;

  @ApiProperty({ nullable: true, type: String })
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
