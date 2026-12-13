import { Inject, Injectable } from '@nestjs/common';
import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';
import { AgentsService } from '../agents/agents.service';
import { AgentStatuses } from '../agents/domain/agent-status';
import {
  CHAIN_SYNC_PORT,
  type ChainSyncPort,
} from '../chain-sync/ports/chain-sync.port';
import type { WorkspaceAccess } from '../identity/ports/workspace-access.port';
import { WORKSPACE_ACCESS } from '../identity/ports/workspace-access.port';
import { WorkspacePermissions } from '../identity/workspace-permissions';
import { canonicalPolicyHash } from './domain/canonical-policy-hash';
import {
  evaluatePolicy,
  providerTrustSnapshot,
  type PolicyEvaluationRequest,
  type PolicyEvaluationResult,
} from './domain/evaluate-policy';
import type { PolicyRecord } from './domain/policy';
import { normalizePolicyRules, type PolicyRules } from './domain/policy-rules';
import {
  POLICY_REPOSITORY,
  type PolicyRepository,
} from './ports/policy.repository';

export type CreatePolicyCommand = {
  workspaceId: string;
  userSubject: string;
  agentId: string;
  rules: PolicyRules;
};

@Injectable()
export class PoliciesService {
  constructor(
    @Inject(POLICY_REPOSITORY) private readonly policies: PolicyRepository,
    private readonly agentsService: AgentsService,
    @Inject(WORKSPACE_ACCESS) private readonly workspaceAccess: WorkspaceAccess,
    @Inject(CHAIN_SYNC_PORT) private readonly chainSync: ChainSyncPort,
  ) {}

  async createVersion(command: CreatePolicyCommand): Promise<PolicyRecord> {
    await this.workspaceAccess.assertCan(
      command.userSubject,
      command.workspaceId,
      WorkspacePermissions.POLICIES_WRITE,
    );

    const agent = await this.agentsService.get({
      workspaceId: command.workspaceId,
      userSubject: command.userSubject,
      agentId: command.agentId,
    });

    if (agent.status === AgentStatuses.REVOKED) {
      throw new AppError(
        ErrorCodes.POLICY_AGENT_REVOKED,
        'Cannot create policy versions for a revoked agent',
        409,
      );
    }

    let rules: PolicyRules;
    try {
      rules = normalizePolicyRules(command.rules);
    } catch (error) {
      throw new AppError(
        ErrorCodes.VALIDATION_ERROR,
        error instanceof Error ? error.message : 'Invalid policy rules',
        400,
      );
    }

    if (
      rules.activeFrom &&
      rules.expiresAt &&
      new Date(rules.activeFrom) >= new Date(rules.expiresAt)
    ) {
      throw new AppError(
        ErrorCodes.VALIDATION_ERROR,
        'activeFrom must be earlier than expiresAt',
        400,
      );
    }

    const created = await this.policies.createVersion({
      agentId: agent.id,
      workspaceId: agent.workspaceId,
      rules,
      policyHash: canonicalPolicyHash(rules),
      createdBySubject: command.userSubject,
      activeFrom: rules.activeFrom ? new Date(rules.activeFrom) : null,
      expiresAt: rules.expiresAt ? new Date(rules.expiresAt) : null,
    });

    await this.chainSync.enqueuePublishPolicy({
      workspaceId: created.workspaceId,
      agentId: created.agentId,
      policyId: created.id,
    });
    return created;
  }

  async listForAgent(
    workspaceId: string,
    userSubject: string,
    agentId: string,
  ): Promise<PolicyRecord[]> {
    await this.workspaceAccess.assertCan(
      userSubject,
      workspaceId,
      WorkspacePermissions.POLICIES_READ,
    );
    await this.agentsService.get({ workspaceId, userSubject, agentId });
    return this.policies.listByAgent(agentId);
  }

  async getById(
    workspaceId: string,
    userSubject: string,
    policyId: string,
  ): Promise<PolicyRecord> {
    await this.workspaceAccess.assertCan(
      userSubject,
      workspaceId,
      WorkspacePermissions.POLICIES_READ,
    );

    const policy = await this.policies.findById(policyId);
    if (!policy || policy.workspaceId !== workspaceId) {
      throw new AppError(ErrorCodes.POLICY_NOT_FOUND, 'Policy not found', 404);
    }

    await this.agentsService.get({
      workspaceId,
      userSubject,
      agentId: policy.agentId,
    });

    return policy;
  }

  async requireActiveForAgent(
    workspaceId: string,
    userSubject: string,
    agentId: string,
  ): Promise<PolicyRecord> {
    await this.agentsService.get({ workspaceId, userSubject, agentId });
    const policy = await this.policies.findActiveByAgent(agentId);
    if (!policy || policy.workspaceId !== workspaceId) {
      throw new AppError(
        ErrorCodes.POLICY_NOT_FOUND,
        'No active policy is available for this agent',
        404,
      );
    }
    return policy;
  }

  /**
   * Pure dry-run evaluation of draft policy rules against a hypothetical payment request.
   * Persists nothing and reserves no budget.
   */
  async simulate(input: {
    workspaceId: string;
    userSubject: string;
    rules: PolicyRules;
    request: PolicyEvaluationRequest;
    spentTodayBaseUnits?: string;
    spentMonthBaseUnits?: string;
    requestsInLastHour?: number;
    providerVerified?: boolean;
  }): Promise<PolicyEvaluationResult> {
    await this.workspaceAccess.assertCan(
      input.userSubject,
      input.workspaceId,
      WorkspacePermissions.POLICIES_READ,
    );

    let rules: PolicyRules;
    try {
      rules = normalizePolicyRules(input.rules);
    } catch (error) {
      throw new AppError(
        ErrorCodes.VALIDATION_ERROR,
        error instanceof Error ? error.message : 'Invalid policy rules',
        400,
      );
    }

    if (
      rules.activeFrom &&
      rules.expiresAt &&
      new Date(rules.activeFrom) >= new Date(rules.expiresAt)
    ) {
      throw new AppError(
        ErrorCodes.VALIDATION_ERROR,
        'activeFrom must be earlier than expiresAt',
        400,
      );
    }

    return evaluatePolicy({
      agentStatus: AgentStatuses.ACTIVE,
      policyVersion: 0,
      policyHash: canonicalPolicyHash(rules),
      rules,
      request: input.request,
      trust: providerTrustSnapshot({
        verified: input.providerVerified ?? true,
        adminVerified: input.providerVerified ?? true,
      }),
      risk: {
        isDuplicate: false,
        spentTodayBaseUnits: input.spentTodayBaseUnits ?? '0',
        spentMonthBaseUnits: input.spentMonthBaseUnits ?? '0',
        requestsInLastHour: input.requestsInLastHour ?? 0,
        recentFailedSettlements: 0,
        incidentActive: false,
        materialAmountChange: false,
        materialRecipientChange: false,
      },
      now: new Date(),
    });
  }
}
