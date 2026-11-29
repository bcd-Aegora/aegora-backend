import { ApiProperty } from '@nestjs/swagger';
import type { RiskIncidentRecord } from '../ports/incident.port';

export class IncidentResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  workspaceId!: string;

  @ApiProperty({ nullable: true, type: String })
  agentId!: string | null;

  @ApiProperty({ enum: ['ACTIVE', 'CLEARED'] })
  status!: 'ACTIVE' | 'CLEARED';

  @ApiProperty()
  summary!: string;

  @ApiProperty()
  openedBySubject!: string;

  @ApiProperty({ nullable: true, type: String })
  clearedBySubject!: string | null;

  @ApiProperty()
  openedAt!: string;

  @ApiProperty({ nullable: true, type: String })
  clearedAt!: string | null;
}

export function toIncidentResponse(
  row: RiskIncidentRecord,
): IncidentResponseDto {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    agentId: row.agentId,
    status: row.status,
    summary: row.summary,
    openedBySubject: row.openedBySubject,
    clearedBySubject: row.clearedBySubject,
    openedAt: row.openedAt.toISOString(),
    clearedAt: row.clearedAt?.toISOString() ?? null,
  };
}
