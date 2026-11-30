import { Inject, Injectable } from '@nestjs/common';
import { AppError } from '../../../app/errors/app-error';
import { ErrorCodes } from '../../../app/errors/error-codes';
import { AgentsService } from '../../agents/agents.service';
import { PoliciesService } from '../../policies/policies.service';
import { TRUST_PORT, type TrustPort } from '../../preflight/ports/trust.port';
import {
  INCIDENT_PORT,
  type IncidentPort,
} from '../../risk/ports/incident.port';
import type {
  GovernanceState,
  GovernanceStatePort,
} from '../ports/governance-state.port';

/** Reads live agent, policy, incident and provider state through their modules. */
@Injectable()
export class ServiceGovernanceStateAdapter implements GovernanceStatePort {
  constructor(
    private readonly agents: AgentsService,
    private readonly policies: PoliciesService,
    @Inject(INCIDENT_PORT) private readonly incidents: IncidentPort,
    @Inject(TRUST_PORT) private readonly trust: TrustPort,
  ) {}

  async read(input: {
    workspaceId: string;
    userSubject: string;
    agentId: string;
    providerId: string;
  }): Promise<GovernanceState> {
    const agent = await this.agents.get(input);
    const [activePolicy, incidentActive, trust] = await Promise.all([
      this.activePolicy(input),
      this.incidents.hasActiveIncident(input.workspaceId, input.agentId),
      this.trust.getProviderTrust({
        workspaceId: input.workspaceId,
        providerId: input.providerId,
      }),
    ]);
    return {
      agentStatus: agent.status,
      activePolicy,
      incidentActive,
      providerVerified: trust.verified,
    };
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
