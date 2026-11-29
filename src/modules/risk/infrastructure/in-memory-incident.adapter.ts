import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type {
  IncidentPort,
  OpenIncidentInput,
  RiskIncidentRecord,
} from '../ports/incident.port';

@Injectable()
export class InMemoryIncidentAdapter implements IncidentPort {
  private readonly byId = new Map<string, RiskIncidentRecord>();

  reset(): void {
    this.byId.clear();
  }

  async hasActiveIncident(
    workspaceId: string,
    agentId: string,
  ): Promise<boolean> {
    for (const row of this.byId.values()) {
      if (
        row.workspaceId === workspaceId &&
        row.status === 'ACTIVE' &&
        (row.agentId === null || row.agentId === agentId)
      ) {
        return true;
      }
    }
    return false;
  }

  async open(input: OpenIncidentInput): Promise<RiskIncidentRecord> {
    const row: RiskIncidentRecord = {
      id: randomUUID(),
      workspaceId: input.workspaceId,
      agentId: input.agentId?.trim() ? input.agentId.trim() : null,
      status: 'ACTIVE',
      summary: input.summary.trim(),
      openedBySubject: input.openedBySubject,
      clearedBySubject: null,
      openedAt: new Date(),
      clearedAt: null,
    };
    this.byId.set(row.id, row);
    return { ...row };
  }

  async clear(
    incidentId: string,
    clearedBySubject: string,
  ): Promise<RiskIncidentRecord | null> {
    const row = this.byId.get(incidentId);
    if (!row || row.status !== 'ACTIVE') {
      return null;
    }
    row.status = 'CLEARED';
    row.clearedBySubject = clearedBySubject;
    row.clearedAt = new Date();
    return { ...row };
  }

  async listActive(workspaceId: string): Promise<RiskIncidentRecord[]> {
    return [...this.byId.values()]
      .filter((r) => r.workspaceId === workspaceId && r.status === 'ACTIVE')
      .sort((a, b) => b.openedAt.getTime() - a.openedAt.getTime())
      .map((r) => ({ ...r }));
  }
}
