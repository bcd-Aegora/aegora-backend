import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';
import { formatGovernanceEvent } from '../../app/observability/governance-event-log';
import { countDecision } from '../../app/observability/metrics';
import { AgentsService } from '../agents/agents.service';
import {
  APPROVAL_ALERTS,
  type ApprovalAlerts,
} from '../approvals/ports/approval-alerts.port';
import type { WorkspaceAccess } from '../identity/ports/workspace-access.port';
import { WORKSPACE_ACCESS } from '../identity/ports/workspace-access.port';
import { apiKeyMayActForAgent } from '../identity/api-key-principal';
import { WorkspacePermissions } from '../identity/workspace-permissions';
import { Decisions } from '../policies/domain/decision';
import { evaluatePolicy } from '../policies/domain/evaluate-policy';
import { ReasonCodes } from '../policies/domain/reason-codes';
import { PoliciesService } from '../policies/policies.service';
import { ProvidersService } from '../providers/providers.service';
import { BUDGET_PORT, type BudgetPort } from '../risk/ports/budget.port';
import {
  utcDayWindow,
  type DailyDecisionCounts,
} from './domain/decision-counts';
import { requestFingerprint } from './domain/request-fingerprint';
import type { PreflightResult } from './domain/preflight-result';
import {
  PREFLIGHT_DECISION_REPOSITORY,
  type PreflightDecisionRepository,
} from './ports/preflight-decision.repository';
import { RISK_PORT, type RiskPort } from './ports/risk.port';
import { TRUST_PORT, type TrustPort } from './ports/trust.port';

/** Default human-review window for REVIEW decisions. */
export const DEFAULT_APPROVAL_TTL_MS = 60 * 60 * 1000;

export type RunPreflightCommand = {
  workspaceId: string;
  userSubject: string;
  agentId: string;
  idempotencyKey: string;
  amountBaseUnits: string;
  asset: string;
  network: string;
  providerId: string;
  category?: string | null;
  orderId?: string | null;
  correlationId?: string | null;
  /** Agent the caller's API key is bound to. Null when unbound or a human. */
  apiKeyAgentId?: string | null;
  now?: Date;
};

export type CountDecisionsQuery = {
  workspaceId: string;
  userSubject: string;
  /** UTC day as YYYY-MM-DD; today when omitted. */
  day?: string;
};

@Injectable()
export class PreflightService {
  private readonly logger = new Logger(PreflightService.name);

  constructor(
    private readonly agentsService: AgentsService,
    private readonly policiesService: PoliciesService,
    @Inject(PREFLIGHT_DECISION_REPOSITORY)
    private readonly decisions: PreflightDecisionRepository,
    @Inject(TRUST_PORT) private readonly trust: TrustPort,
    @Inject(RISK_PORT) private readonly risk: RiskPort,
    @Inject(WORKSPACE_ACCESS) private readonly workspaceAccess: WorkspaceAccess,
    @Optional() @Inject(BUDGET_PORT) private readonly budget?: BudgetPort,
    @Optional() private readonly providers?: ProvidersService,
    @Optional()
    @Inject(APPROVAL_ALERTS)
    private readonly approvalAlerts?: ApprovalAlerts,
  ) {}

  /** Every decision counts, including blocked requests that never reach payment. */
  async countDecisions(
    query: CountDecisionsQuery,
  ): Promise<DailyDecisionCounts> {
    await this.workspaceAccess.assertCan(
      query.userSubject,
      query.workspaceId,
      WorkspacePermissions.PAYMENTS_READ,
    );

    const day = query.day ?? new Date().toISOString().slice(0, 10);
    const { from, to } = utcDayWindow(day);
    const counts = await this.decisions.countByDecision(
      query.workspaceId,
      from,
      to,
    );
    return { day, counts };
  }

  async run(command: RunPreflightCommand): Promise<PreflightResult> {
    await this.workspaceAccess.assertCan(
      command.userSubject,
      command.workspaceId,
      WorkspacePermissions.PREFLIGHT_RUN,
    );
    if (!apiKeyMayActForAgent(command.apiKeyAgentId, command.agentId)) {
      throw new AppError(
        ErrorCodes.WORKSPACE_ACCESS_DENIED,
        'API key is bound to a different agent',
        403,
      );
    }

    const agent = await this.agentsService.get({
      workspaceId: command.workspaceId,
      userSubject: command.userSubject,
      agentId: command.agentId,
    });

    const category = command.category?.trim() ? command.category.trim() : null;
    const orderId = command.orderId?.trim() || null;
    const fingerprint = requestFingerprint({
      agentId: agent.id,
      amountBaseUnits: command.amountBaseUnits,
      asset: command.asset,
      network: command.network,
      providerId: command.providerId,
      category,
      orderId,
    });

    const existing = await this.decisions.findByIdempotencyKey(
      command.workspaceId,
      agent.id,
      command.idempotencyKey,
    );
    if (existing) {
      if (existing.requestFingerprint !== fingerprint) {
        throw new AppError(
          ErrorCodes.IDEMPOTENCY_KEY_REUSE,
          'Idempotency key was reused with a different payment request',
          409,
        );
      }
      return existing.result;
    }

    const policy = await this.policiesService.requireActiveForAgent(
      command.workspaceId,
      command.userSubject,
      agent.id,
    );

    const payToSnapshot =
      (await this.providers?.resolveActivePayTo(
        command.workspaceId,
        command.providerId,
      )) ?? null;

    // Before the budget is read: requests that can no longer be paid free it.
    await this.budget?.releaseUnspendable({
      workspaceId: command.workspaceId,
      agentId: agent.id,
      activePolicyVersion: policy.version,
      now: command.now ?? new Date(),
    });

    const [trust, risk] = await Promise.all([
      this.trust.getProviderTrust({
        workspaceId: command.workspaceId,
        providerId: command.providerId,
      }),
      this.risk.getRiskSnapshot({
        workspaceId: command.workspaceId,
        agentId: agent.id,
        requestFingerprint: fingerprint,
        providerId: command.providerId.trim(),
        orderId,
        activePolicyVersion: policy.version,
        amountBaseUnits: command.amountBaseUnits,
        payTo: payToSnapshot,
      }),
    ]);

    const now = command.now ?? new Date();
    let evaluation = evaluatePolicy({
      agentStatus: agent.status,
      policyVersion: policy.version,
      policyHash: policy.policyHash,
      rules: policy.rules,
      request: {
        amountBaseUnits: command.amountBaseUnits,
        asset: command.asset,
        network: command.network,
        providerId: command.providerId,
        category,
      },
      trust,
      risk,
      now,
    });

    let paymentRequestId: string | undefined;
    if (
      this.budget &&
      (evaluation.decision === Decisions.ALLOW ||
        evaluation.decision === Decisions.REVIEW)
    ) {
      const reserved = await this.budget.tryReserve({
        workspaceId: command.workspaceId,
        agentId: agent.id,
        idempotencyKey: command.idempotencyKey,
        amountBaseUnits: command.amountBaseUnits,
        dailyBudgetBaseUnits: policy.rules.dailyBudgetBaseUnits,
        monthlyBudgetBaseUnits: policy.rules.monthlyBudgetBaseUnits,
        repeat: {
          providerId: command.providerId.trim(),
          orderId,
          requestFingerprint: fingerprint,
        },
        activePolicyVersion: policy.version,
        velocityLimitPerHour: policy.rules.velocityLimitPerHour,
        now,
      });
      if (!reserved.ok) {
        evaluation = {
          ...evaluation,
          decision: Decisions.BLOCK,
          reasonCodes: [ReasonCodes[reserved.reason]],
        };
      } else {
        paymentRequestId = reserved.paymentRequestId;
      }
    }

    const evaluatedAt = new Date(evaluation.evaluatedAt);
    const approvalExpiresAt =
      evaluation.decision === Decisions.REVIEW
        ? new Date(evaluatedAt.getTime() + DEFAULT_APPROVAL_TTL_MS)
        : null;

    let createdApprovalId: string | null = null;
    const result = await this.decisions.persist({
      workspaceId: command.workspaceId,
      agentId: agent.id,
      idempotencyKey: command.idempotencyKey,
      paymentRequestId,
      amountBaseUnits: command.amountBaseUnits,
      asset: command.asset.trim(),
      network: command.network.trim(),
      providerId: command.providerId.trim(),
      category,
      payToSnapshot,
      requestFingerprint: fingerprint,
      orderId,
      createdBySubject: command.userSubject,
      correlationId: command.correlationId ?? null,
      policyId: policy.id,
      policyVersion: evaluation.policyVersion,
      policyHash: evaluation.policyHash,
      decision: evaluation.decision,
      reasonCodes: evaluation.reasonCodes,
      trustEvidence: trust,
      evaluatedAt,
      approvalExpiresAt,
      onApprovalCreated: (approvalId) => {
        createdApprovalId = approvalId;
      },
    });

    if (createdApprovalId && approvalExpiresAt) {
      // Not awaited: a slow mail server or webhook must not delay the decision.
      void this.approvalAlerts
        ?.requested({
          workspaceId: command.workspaceId,
          approvalId: createdApprovalId,
          paymentRequestId: result.requestId,
          agentName: agent.name,
          amountBaseUnits: command.amountBaseUnits,
          asset: command.asset.trim(),
          network: command.network.trim(),
          providerId: command.providerId.trim(),
          reasonCodes: result.reasonCodes,
          expiresAt: approvalExpiresAt,
        })
        .catch(() => {
          this.logger.warn(`Approval alert failed for ${result.requestId}`);
        });
    }

    countDecision(result.decision);
    this.logger.log(
      formatGovernanceEvent({
        event: 'preflight.evaluated',
        workspaceId: command.workspaceId,
        correlationId: result.correlationId,
        decision: result.decision,
        reasonCodes: result.reasonCodes,
        paymentRequestId: paymentRequestId ?? null,
        policyVersion: result.policyVersion,
      }),
    );

    return result;
  }
}
