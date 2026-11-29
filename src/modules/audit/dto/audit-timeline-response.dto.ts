import { ApiProperty } from '@nestjs/swagger';
import { Decisions, type Decision } from '../../policies/domain/decision';
import {
  AuditStepIds,
  AuditStepStates,
  type AuditStepId,
  type AuditStepState,
  type AuditTimeline,
} from '../domain/audit-timeline';

export class AuditTimelineStepDto {
  @ApiProperty({ enum: Object.values(AuditStepIds) })
  id!: AuditStepId;

  @ApiProperty({ enum: Object.values(AuditStepStates) })
  state!: AuditStepState;

  @ApiProperty()
  title!: string;

  @ApiProperty({ nullable: true, type: String })
  occurredAt!: string | null;

  @ApiProperty()
  summary!: string;
}

export class AuditTimelineResponseDto {
  @ApiProperty()
  paymentRequestId!: string;

  @ApiProperty()
  workspaceId!: string;

  @ApiProperty()
  agentId!: string;

  @ApiProperty({ nullable: true, type: String })
  correlationId!: string | null;

  @ApiProperty()
  amountBaseUnits!: string;

  @ApiProperty()
  asset!: string;

  @ApiProperty()
  network!: string;

  @ApiProperty()
  providerId!: string;

  @ApiProperty()
  requestFingerprint!: string;

  @ApiProperty({ enum: Object.values(Decisions), nullable: true })
  decision!: Decision | null;

  @ApiProperty({ type: [String] })
  reasonCodes!: string[];

  @ApiProperty({ nullable: true, type: Number })
  policyVersion!: number | null;

  @ApiProperty({ nullable: true, type: String })
  policyHash!: string | null;

  @ApiProperty({ type: [AuditTimelineStepDto] })
  steps!: AuditTimelineStepDto[];
}

export function toAuditTimelineResponse(
  timeline: AuditTimeline,
): AuditTimelineResponseDto {
  return {
    paymentRequestId: timeline.paymentRequestId,
    workspaceId: timeline.workspaceId,
    agentId: timeline.agentId,
    correlationId: timeline.correlationId,
    amountBaseUnits: timeline.amountBaseUnits,
    asset: timeline.asset,
    network: timeline.network,
    providerId: timeline.providerId,
    requestFingerprint: timeline.requestFingerprint,
    decision: timeline.decision,
    reasonCodes: [...timeline.reasonCodes],
    policyVersion: timeline.policyVersion,
    policyHash: timeline.policyHash,
    steps: timeline.steps.map((step) => ({
      id: step.id,
      state: step.state,
      title: step.title,
      occurredAt: step.occurredAt?.toISOString() ?? null,
      summary: step.summary,
    })),
  };
}
