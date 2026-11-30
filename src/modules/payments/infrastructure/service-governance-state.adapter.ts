import { Inject, Injectable } from '@nestjs/common';
import { AppError } from '../../../app/errors/app-error';
import { ErrorCodes } from '../../../app/errors/error-codes';
import { AgentsService } from '../../agents/agents.service';
import { PoliciesService } from '../../policies/policies.service';
import {
  INCIDENT_PORT,
  type IncidentPort,
} from '../../risk/ports/incident.port';
import type {
  GovernanceState,
  GovernanceStatePort,
} from '../ports/governance-state.port';

/** Reads live agent, policy and incident state through their own modules. */
@Injectable()
export class ServiceGovernanceStateAdapter implements GovernanceStatePort {
  constructor(
    private readonly agents: AgentsService,
    private readonly policies: PoliciesService,
    @Inject(INCIDENT_PORT) private readonly incidents: IncidentPort,
  ) {}

  async read(input: {
    workspaceId: string;
    userSubject: string;
    agentId: string;
  }): Promise<GovernanceState> {
    const agent = await this.agents.get(input);
    const [activePolicy, incidentActive] = await Promise.all([
      this.activePolicy(input),
      this.incidents.hasActiveIncident(input.workspaceId, input.agentId),
    ]);
    return { agentStatus: agent.status, activePolicy, incidentActive };
  }

  private async activePolicy(input: {
    workspaceId: string;
    userSubject: string;
    agentId: string;
  }): Promise<GovernanceState['activePolicy']> {
    try {
      const policy = await this.policies.requireActiveForAgent(
        input.workspaceId,
        input.userSubject,
        input.agentId,
      );
      return {
        version: policy.version,
        policyHash: policy.policyHash,
        activeFrom: policy.activeFrom,
        expiresAt: policy.expiresAt,
      };
    } catch (error) {
      if (
        error instanceof AppError &&
        error.code === ErrorCodes.POLICY_NOT_FOUND
      ) {
        return null;
      }
      throw error;
    }
  }
}
