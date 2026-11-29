import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import type {
  IncidentPort,
  OpenIncidentInput,
  RiskIncidentRecord,
} from '../ports/incident.port';

@Injectable()
export class PrismaIncidentAdapter implements IncidentPort {
  constructor(private readonly prisma: PrismaService) {}

  async hasActiveIncident(
    workspaceId: string,
    agentId: string,
  ): Promise<boolean> {
    const count = await this.prisma.riskIncident.count({
      where: {
        workspaceId,
        status: 'ACTIVE',
        OR: [{ agentId: null }, { agentId }],
      },
    });
    return count > 0;
  }

  async open(input: OpenIncidentInput): Promise<RiskIncidentRecord> {
    const row = await this.prisma.riskIncident.create({
      data: {
        workspaceId: input.workspaceId,
        agentId: input.agentId?.trim() ? input.agentId.trim() : null,
        summary: input.summary.trim(),
        openedBySubject: input.openedBySubject,
        status: 'ACTIVE',
      },
    });
    return toRecord(row);
  }

  async clear(
    incidentId: string,
    clearedBySubject: string,
  ): Promise<RiskIncidentRecord | null> {
    const existing = await this.prisma.riskIncident.findFirst({
      where: { id: incidentId, status: 'ACTIVE' },
    });
    if (!existing) {
      return null;
    }
    const row = await this.prisma.riskIncident.update({
      where: { id: incidentId },
      data: {
        status: 'CLEARED',
        clearedBySubject,
        clearedAt: new Date(),
      },
    });
    return toRecord(row);
  }

  async listActive(workspaceId: string): Promise<RiskIncidentRecord[]> {
    const rows = await this.prisma.riskIncident.findMany({
      where: { workspaceId, status: 'ACTIVE' },
      orderBy: { openedAt: 'desc' },
    });
    return rows.map(toRecord);
  }
}

function toRecord(row: {
  id: string;
  workspaceId: string;
  agentId: string | null;
  status: 'ACTIVE' | 'CLEARED';
  summary: string;
  openedBySubject: string;
  clearedBySubject: string | null;
  openedAt: Date;
  clearedAt: Date | null;
}): RiskIncidentRecord {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    agentId: row.agentId,
    status: row.status,
    summary: row.summary,
    openedBySubject: row.openedBySubject,
    clearedBySubject: row.clearedBySubject,
    openedAt: row.openedAt,
    clearedAt: row.clearedAt,
  };
}
