import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { ChainSyncJobRecord } from '../../chain-sync/ports/chain-sync.port';
import type { WorkspaceApproverSet } from '../domain/approver-set';

export class ApproverSetResponseDto {
  @ApiProperty({ example: 'ws_123' })
  workspaceId!: string;

  @ApiProperty({
    nullable: true,
    type: Number,
    example: 1,
    description: 'Null until a threshold has been set.',
  })
  threshold!: number | null;

  @ApiProperty({
    type: [String],
    example: ['0x1111111111111111111111111111111111111111'],
  })
  approvers!: string[];
}

export class ChainSyncStatusResponseDto {
  @ApiProperty({ example: 'b1f0c0de-3a7e-4f8e-9d0b-6f2a1c9e7d10' })
  jobId!: string;

  @ApiProperty({
    enum: [
      'PENDING',
      'PROCESSING',
      'SUCCEEDED',
      'FAILED',
      'SUPERSEDED',
      'SKIPPED',
    ],
  })
  status!: string;
}

export class ReplaceApproversResponseDto extends ApproverSetResponseDto {
  @ApiPropertyOptional({
    type: ChainSyncStatusResponseDto,
    description:
      'Registry reconcile job. PENDING until the worker applies it; SKIPPED when PAYMENT_MANAGER_MODE is not rpc-v2.',
  })
  chainSync!: ChainSyncStatusResponseDto;
}

export function toApproverSetResponse(
  set: WorkspaceApproverSet,
): ApproverSetResponseDto {
  return {
    workspaceId: set.workspaceId,
    threshold: set.threshold,
    approvers: set.approvers,
  };
}

export function toChainSyncStatus(
  job: ChainSyncJobRecord,
): ChainSyncStatusResponseDto {
  return { jobId: job.id, status: job.status };
}
