import { ApiProperty } from '@nestjs/swagger';
import type { ChainSyncStoredJob } from '../ports/chain-sync-job.store';

export class ChainSyncJobResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: ['AGENT', 'POLICY', 'PROVIDER'] })
  entityType!: ChainSyncStoredJob['entityType'];

  @ApiProperty({
    description:
      'Agent id for AGENT and POLICY jobs; provider key for PROVIDER jobs',
  })
  entityId!: string;

  @ApiProperty({
    enum: [
      'REGISTER_AGENT',
      'SET_AGENT_STATUS',
      'PUBLISH_POLICY',
      'REGISTER_PROVIDER',
      'SET_PROVIDER_STATUS',
    ],
  })
  operation!: ChainSyncStoredJob['operation'];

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
  status!: ChainSyncStoredJob['status'];

  @ApiProperty()
  attemptCount!: number;

  @ApiProperty({ type: String, nullable: true })
  lastError!: string | null;

  @ApiProperty({ type: String, nullable: true })
  txHash!: string | null;

  @ApiProperty()
  createdAt!: string;

  @ApiProperty()
  updatedAt!: string;
}

export function toChainSyncJobResponse(
  job: ChainSyncStoredJob,
): ChainSyncJobResponseDto {
  return {
    id: job.id,
    entityType: job.entityType,
    entityId: job.entityId,
    operation: job.operation,
    status: job.status,
    attemptCount: job.attemptCount,
    lastError: job.lastError,
    txHash: job.txHash,
    createdAt: job.createdAt.toISOString(),
    updatedAt: job.updatedAt.toISOString(),
  };
}
