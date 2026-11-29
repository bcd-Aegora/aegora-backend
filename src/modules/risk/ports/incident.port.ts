export const INCIDENT_PORT = Symbol('INCIDENT_PORT');

export type RiskIncidentRecord = {
  id: string;
  workspaceId: string;
  agentId: string | null;
  status: 'ACTIVE' | 'CLEARED';
  summary: string;
  openedBySubject: string;
  clearedBySubject: string | null;
  openedAt: Date;
  clearedAt: Date | null;
};

export type OpenIncidentInput = {
  workspaceId: string;
  agentId?: string | null;
  summary: string;
  openedBySubject: string;
};

export type IncidentPort = {
  hasActiveIncident(workspaceId: string, agentId: string): Promise<boolean>;
  open(input: OpenIncidentInput): Promise<RiskIncidentRecord>;
  clear(
    incidentId: string,
    clearedBySubject: string,
  ): Promise<RiskIncidentRecord | null>;
  listActive(workspaceId: string): Promise<RiskIncidentRecord[]>;
};
