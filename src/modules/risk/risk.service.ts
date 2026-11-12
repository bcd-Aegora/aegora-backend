import { Inject, Injectable } from '@nestjs/common';
import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';
import type { WorkspaceAccess } from '../identity/ports/workspace-access.port';
import { WORKSPACE_ACCESS } from '../identity/ports/workspace-access.port';
import { WorkspacePermissions } from '../identity/workspace-permissions';
import {
  INCIDENT_PORT,
  type IncidentPort,
  type RiskIncidentRecord,
} from './ports/incident.port';

@Injectable()
export class RiskService {
  constructor(
    @Inject(INCIDENT_PORT) private readonly incidents: IncidentPort,
    @Inject(WORKSPACE_ACCESS) private readonly workspaceAccess: WorkspaceAccess,
  ) {}

  async listActive(
    workspaceId: string,
    userSubject: string,
  ): Promise<RiskIncidentRecord[]> {
    await this.workspaceAccess.assertCan(
      userSubject,
      workspaceId,
      WorkspacePermissions.POLICIES_READ,
    );
    return this.incidents.listActive(workspaceId);
  }

  async openIncident(input: {
    workspaceId: string;
    userSubject: string;
    summary: string;
    agentId?: string | null;
  }): Promise<RiskIncidentRecord> {
    await this.workspaceAccess.assertCan(
      input.userSubject,
      input.workspaceId,
      WorkspacePermissions.POLICIES_WRITE,
    );
    const summary = input.summary.trim();
    if (!summary) {
      throw new AppError(
        ErrorCodes.VALIDATION_ERROR,
        'Incident summary is required',
        400,
      );
    }
    return this.incidents.open({
      workspaceId: input.workspaceId,
      agentId: input.agentId,
      summary,
      openedBySubject: input.userSubject,
    });
  }

  async clearIncident(input: {
    workspaceId: string;
    userSubject: string;
    incidentId: string;
  }): Promise<RiskIncidentRecord> {
    await this.workspaceAccess.assertCan(
      input.userSubject,
      input.workspaceId,
      WorkspacePermissions.POLICIES_WRITE,
    );
    const cleared = await this.incidents.clear(
      input.incidentId,
      input.userSubject,
    );
    if (!cleared || cleared.workspaceId !== input.workspaceId) {
      throw new AppError(
        ErrorCodes.NOT_FOUND,
        'Active incident not found',
        404,
      );
    }
    return cleared;
  }
}
