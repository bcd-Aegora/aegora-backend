import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';
import { formatGovernanceEvent } from '../../app/observability/governance-event-log';
import { countPayment } from '../../app/observability/metrics';
import {
  APPROVAL_REPOSITORY,
  type ApprovalRepository,
} from '../approvals/ports/approval.repository';
import { ApprovalStatuses } from '../approvals/domain/approval-status';
import type { WorkspaceAccess } from '../identity/ports/workspace-access.port';
import { WORKSPACE_ACCESS } from '../identity/ports/workspace-access.port';
import { apiKeyMayActForAgent } from '../identity/api-key-principal';
import { WorkspacePermissions } from '../identity/workspace-permissions';
import { Decisions } from '../policies/domain/decision';
import {
  SERVICE_METRICS_PORT,
  type ServiceMetricsPort,
} from '../providers/ports/service-metrics.port';
import { ReceiptsService } from '../receipts/receipts.service';
import { BUDGET_PORT, type BudgetPort } from '../risk/ports/budget.port';
import {
  WEBHOOK_DISPATCHER,
  type WebhookDispatcher,
} from '../webhooks/ports/webhook-dispatcher.port';
import {
  APPROVAL_EVIDENCE_READER,
  type ApprovalEvidenceReader,
} from './ports/approval-evidence.port';
import {
  checkSettlementGuard,
  recipientChanged,
} from './domain/settlement-guard';
import type { TransactionRecord } from './domain/transaction';
import {
  TransactionStatuses,
  canTransitionTransactionStatus,
  isTerminalTransactionStatus,
} from './domain/transaction-status';
import {
  GOVERNANCE_STATE_PORT,
  type GovernanceStatePort,
} from './ports/governance-state.port';
import {
  REGISTRY_READINESS_PORT,
  type RegistryReadinessPort,
} from './ports/registry-readiness.port';
import {
  VAULT_REFILL_PORT,
  type VaultRefillPort,
} from './ports/vault-refill.port';
import {
  PAYMENT_AUTHORIZATION_PORT,
  type PaymentAuthorizationPort,
} from './ports/payment-authorization.port';
import {
  PAYMENT_MANAGER_PORT,
  type PaymentManagerPort,
} from './ports/payment-manager.port';
import {
  PAID_SERVICE_GATE,
  type PaidServiceGate,
} from './ports/paid-service-gate.port';
import { PAYMENT_PORT, type PaymentPort } from './ports/payment.port';
import {
  ASSET_ADDRESS_RESOLVER_PORT,
  PAYTO_RESOLVER_PORT,
  type AssetAddressResolverPort,
  type PayToResolverPort,
} from './ports/payto.resolver.port';
import {
  SETTLEMENT_CONTEXT_PORT,
  type SettlementContext,
  type SettlementContextPort,
} from './ports/settlement-context.port';
import {
  TRANSACTION_REPOSITORY,
  type TransactionRepository,
} from './ports/transaction.repository';

/** Bound authorization TTL after settle is requested (off-chain gate). */
const AUTHORIZATION_TTL_MS = 15 * 60 * 1000;

/** The approval fields the settlement guard needs. */
type ApprovalWindow = { decidedAt: Date | null; expiresAt: Date };

export type SettlePaymentCommand = {
  workspaceId: string;
  userSubject: string;
  paymentRequestId: string;
  /** Agent the caller's API key is bound to. Null when unbound or a human. */
  apiKeyAgentId?: string | null;
  now?: Date;
};

export type ReconcilePaymentCommand = {
  workspaceId: string;
  userSubject: string;
  transactionId: string;
  now?: Date;
};

/** A normal settlement is over well within this, so the sweep waits it out. */
const RECONCILE_AFTER_MS = 2 * 60_000;
const RECONCILE_PAGE_SIZE = 50;

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    @Inject(TRANSACTION_REPOSITORY)
    private readonly transactions: TransactionRepository,
    @Inject(SETTLEMENT_CONTEXT_PORT)
    private readonly settlementContexts: SettlementContextPort,
    @Inject(PAYMENT_AUTHORIZATION_PORT)
    private readonly authorizations: PaymentAuthorizationPort,
    @Inject(PAYMENT_MANAGER_PORT)
    private readonly paymentManager: PaymentManagerPort,
    @Inject(PAYTO_RESOLVER_PORT)
    private readonly payToResolver: PayToResolverPort,
    @Inject(ASSET_ADDRESS_RESOLVER_PORT)
    private readonly assetResolver: AssetAddressResolverPort,
    @Inject(PAYMENT_PORT) private readonly payments: PaymentPort,
    @Inject(APPROVAL_REPOSITORY) private readonly approvals: ApprovalRepository,
    @Inject(WORKSPACE_ACCESS) private readonly workspaceAccess: WorkspaceAccess,
    @Inject(GOVERNANCE_STATE_PORT)
    private readonly governance: GovernanceStatePort,
    @Inject(REGISTRY_READINESS_PORT)
    private readonly registryReadiness: RegistryReadinessPort,
    @Optional() @Inject(BUDGET_PORT) private readonly budget?: BudgetPort,
    @Optional() private readonly receipts?: ReceiptsService,
    @Optional()
    @Inject(SERVICE_METRICS_PORT)
    private readonly serviceMetrics?: ServiceMetricsPort,
    @Optional()
    @Inject(WEBHOOK_DISPATCHER)
    private readonly webhooks?: WebhookDispatcher,
    @Optional()
    @Inject(VAULT_REFILL_PORT)
    private readonly vaultRefill?: VaultRefillPort,
    @Optional()
    @Inject(APPROVAL_EVIDENCE_READER)
    private readonly approvalEvidence?: ApprovalEvidenceReader,
    @Optional()
    @Inject(PAID_SERVICE_GATE)
    private readonly paidServiceGate?: PaidServiceGate,
  ) {}

  async settle(command: SettlePaymentCommand): Promise<TransactionRecord> {
    await this.workspaceAccess.assertCan(
      command.userSubject,
      command.workspaceId,
      WorkspacePermissions.PAYMENTS_EXECUTE,
    );

    const existing = await this.transactions.findByPaymentRequestId(
      command.paymentRequestId,
    );
    const context = await this.settlementContexts.findByPaymentRequestId(
      command.paymentRequestId,
    );

    // A key bound to one agent must not settle another agent's request. Answer
    // 404 like a missing request, so the key learns nothing about it.
    if (
      !apiKeyMayActForAgent(command.apiKeyAgentId, context?.agentId ?? null)
    ) {
      throw new AppError(
        ErrorCodes.PAYMENT_REQUEST_NOT_FOUND,
        'Payment request not found',
        404,
      );
    }

    if (existing) {
      if (existing.workspaceId !== command.workspaceId) {
        throw new AppError(
          ErrorCodes.PAYMENT_REQUEST_NOT_FOUND,
          'Payment request not found',
          404,
        );
      }
      return context ? this.withDecisionEvidence(existing, context) : existing;
    }

    if (!context || context.workspaceId !== command.workspaceId) {
      throw new AppError(
        ErrorCodes.PAYMENT_REQUEST_NOT_FOUND,
        'Payment request not found',
        404,
      );
    }

    const now = command.now ?? new Date();
    const approval = await this.assertSettlementAllowed(context, now);
    await this.assertStillPermitted(
      context,
      command.userSubject,
      approval,
      now,
    );

    // Compare the recipient before anything is authorized.
    const payTo = await this.payToResolver.resolve(
      context.workspaceId,
      context.providerId,
    );
    if (recipientChanged(context.payToSnapshot, payTo)) {
      throw new AppError(
        ErrorCodes.PAYMENT_SETTLEMENT_DENIED,
        'Payment recipient changed after preflight: run preflight again',
        409,
      );
    }

    // rpc-v2: the contracts refuse anything the Registry does not hold yet.
    // Refuse first with a clear, retryable error, before any chain write.
    await this.assertRegistryReady(context);

    // A URL service that cannot be paid is refused while nothing is claimed.
    await this.paidServiceGate?.assertPayable(context);

    // Pay only against a live reservation, and keep it until the outcome.
    if (
      this.budget &&
      !(await this.budget.claimForSettlement(context.paymentRequestId, now))
    ) {
      // A concurrent settle may have paid and committed it already.
      const winner = await this.transactions.findByPaymentRequestId(
        context.paymentRequestId,
      );
      if (winner) {
        return this.withDecisionEvidence(winner, context);
      }
      throw new AppError(
        ErrorCodes.PAYMENT_SETTLEMENT_DENIED,
        'Budget reservation is no longer held: run preflight again',
        409,
      );
    }

    const reviewEvidence =
      context.decision === Decisions.REVIEW &&
      context.approvalId &&
      this.approvalEvidence
        ? await this.approvalEvidence.loadVerifiedReviewEvidence({
            workspaceId: context.workspaceId,
            approvalId: context.approvalId,
            now,
          })
        : null;

    const expiresAt =
      reviewEvidence?.authorizationExpiresAt ??
      new Date(now.getTime() + AUTHORIZATION_TTL_MS);
    const authorization = await this.authorizations.authorize({
      paymentRequestId: context.paymentRequestId,
      workspaceId: context.workspaceId,
      agentId: context.agentId,
      amountBaseUnits: context.amountBaseUnits,
      asset: context.asset,
      network: context.network,
      providerId: context.providerId,
      policyVersion: context.policyVersion,
      policyHash: context.policyHash,
      approvalId: context.approvalId,
      expiresAt,
    });

    const assetAddress = await this.assetResolver.resolve(
      context.asset,
      context.network,
    );
    const bound = {
      paymentId: context.paymentRequestId,
      agentId: context.agentId,
      payTo,
      assetAddress,
      amountBaseUnits: context.amountBaseUnits,
    };

    await this.paymentManager.authorize({
      ...bound,
      providerId: context.providerId,
      network: context.network,
      policyHash: context.policyHash,
      policyVersion: context.policyVersion,
      approvalRef: context.approvalId,
      // The stored expiry keeps a retry identical to the first attempt.
      expiresAt: authorization.expiresAt,
      now,
      workspaceId: context.workspaceId,
      requestFingerprint: context.requestFingerprint,
      // Fail closed: anything other than ALLOW needs approver signatures on chain.
      requiresApproval: context.decision !== Decisions.ALLOW,
      ...(reviewEvidence ? { approvals: reviewEvidence.approvals } : {}),
    });

    const created = await this.transactions.create({
      workspaceId: context.workspaceId,
      agentId: context.agentId,
      paymentRequestId: context.paymentRequestId,
      amountBaseUnits: context.amountBaseUnits,
      asset: context.asset,
      network: context.network,
      providerId: context.providerId,
      createdBySubject: command.userSubject,
      correlationId: context.correlationId,
    });

    // Concurrent settle may have created first; return the winner.
    if (created.status !== TransactionStatuses.CREATED) {
      return this.withDecisionEvidence(created, context);
    }

    if (
      !canTransitionTransactionStatus(
        created.status,
        TransactionStatuses.SUBMITTED,
      )
    ) {
      throw new AppError(
        ErrorCodes.TRANSACTION_INVALID_TRANSITION,
        `Cannot submit transaction from ${created.status}`,
        409,
      );
    }

    const submitted = await this.transactions.markSubmitted(created.id, now);
    // A concurrent settle submitted it first: report theirs and pay nothing.
    if (!submitted) {
      return this.finishedElsewhere(created.id, context);
    }

    const ready = await this.paymentManager.isReady(bound, now);
    if (!ready) {
      throw new AppError(
        ErrorCodes.PAYMENT_MANAGER_DENIED,
        'PaymentManager authorization is not ready for settlement',
        409,
      );
    }

    const result = await this.payments.execute({
      authorizationId: authorization.id,
      paymentRequestId: context.paymentRequestId,
      workspaceId: context.workspaceId,
      agentId: context.agentId,
      amountBaseUnits: context.amountBaseUnits,
      asset: context.asset,
      network: context.network,
      providerId: context.providerId,
      category: context.category,
      payTo,
      assetAddress,
      now,
    });

    if (result.outcome === 'UNKNOWN') {
      // Money may have moved: keep the budget held, issue no receipt, and do
      // not call it failed. Reconciliation has to read the chain.
      const uncertain = await this.transactions.complete({
        id: submitted.id,
        status: TransactionStatuses.UNCERTAIN,
        settlementReference: result.settlementReference,
        failureDetail: result.failureDetail,
        completedAt: new Date(),
      });
      if (!uncertain) {
        return this.finishedElsewhere(submitted.id, context);
      }
      countPayment('UNCERTAIN');
      this.logger.warn(
        formatGovernanceEvent({
          event: 'payment.uncertain',
          workspaceId: uncertain.workspaceId,
          correlationId: uncertain.correlationId,
          decision: context.decision,
          reasonCodes: context.reasonCodes,
          paymentRequestId: uncertain.paymentRequestId,
          policyVersion: context.policyVersion,
          transactionId: uncertain.id,
          transactionStatus: uncertain.status,
        }),
      );
      return this.withDecisionEvidence(uncertain, context);
    }

    await this.paymentManager.consume(bound, now);
    await this.authorizations.consume(authorization.id, now);

    const nextStatus =
      result.outcome === 'SETTLED'
        ? TransactionStatuses.SETTLED
        : TransactionStatuses.FAILED;

    const completed = await this.transactions.complete({
      id: submitted.id,
      status: nextStatus,
      settlementReference: result.settlementReference,
      failureDetail: result.failureDetail,
      completedAt: new Date(),
    });
    if (!completed) {
      return this.finishedElsewhere(submitted.id, context);
    }

    await this.recordOutcome(completed, context);
    return this.withDecisionEvidence(completed, context);
  }

  /**
   * Finishes a payment left `SUBMITTED` or `UNCERTAIN`, once the system of
   * record shows what happened. Nothing is paid here.
   */
  async reconcile(
    command: ReconcilePaymentCommand,
  ): Promise<TransactionRecord> {
    await this.workspaceAccess.assertCan(
      command.userSubject,
      command.workspaceId,
      WorkspacePermissions.PAYMENTS_EXECUTE,
    );
    const row = await this.transactions.findById(command.transactionId);
    if (!row || row.workspaceId !== command.workspaceId) {
      throw new AppError(
        ErrorCodes.TRANSACTION_NOT_FOUND,
        'Transaction not found',
        404,
      );
    }
    if (isTerminalTransactionStatus(row.status)) {
      return row;
    }
    if (
      !canTransitionTransactionStatus(row.status, TransactionStatuses.SETTLED)
    ) {
      throw new AppError(
        ErrorCodes.TRANSACTION_INVALID_TRANSITION,
        `Cannot reconcile a transaction in ${row.status}`,
        409,
      );
    }
    if (
      !this.payments.findOutcome ||
      (this.payments.canReconcile &&
        !(await this.payments.canReconcile(outcomeQuery(row))))
    ) {
      throw new AppError(
        ErrorCodes.PAYMENT_RECONCILIATION_UNAVAILABLE,
        'This payment adapter keeps no record to reconcile against',
        409,
      );
    }
    return this.resolveFromRecord(row, command.now ?? new Date());
  }

  /**
   * Run on a schedule: reconciles every payment left unfinished for longer
   * than a settlement normally takes. Reads only, like {@link reconcile}.
   */
  async reconcileStuck(now: Date): Promise<void> {
    if (!this.payments.findOutcome) return;
    const submittedBefore = new Date(now.getTime() - RECONCILE_AFTER_MS);
    let createdAfter: Date | null = null;
    for (;;) {
      const rows: TransactionRecord[] = await this.transactions.listUnfinished({
        submittedBefore,
        createdAfter,
        limit: RECONCILE_PAGE_SIZE,
      });
      // One at a time, to go easy on the RPC endpoint.
      for (const row of rows) {
        try {
          if (
            this.payments.canReconcile &&
            !(await this.payments.canReconcile(outcomeQuery(row)))
          ) {
            continue;
          }
          await this.resolveFromRecord(row, now);
        } catch (error) {
          this.logger.warn(
            `Reconcile of transaction ${row.id} failed: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        }
      }
      if (rows.length < RECONCILE_PAGE_SIZE) return;
      createdAfter = rows[rows.length - 1].createdAt;
    }
  }

  /** Records what the system of record shows for one unfinished payment. */
  private async resolveFromRecord(
    row: TransactionRecord,
    now: Date,
  ): Promise<TransactionRecord> {
    const context = await this.settlementContexts.findByPaymentRequestId(
      row.paymentRequestId,
    );
    if (!context) {
      throw new AppError(
        ErrorCodes.PAYMENT_REQUEST_NOT_FOUND,
        'Payment request not found',
        404,
      );
    }

    const result = await this.payments.findOutcome!(outcomeQuery(row));
    if (result.outcome === 'UNKNOWN') {
      return this.withDecisionEvidence(row, context);
    }

    const completed = await this.transactions.complete({
      id: row.id,
      status:
        result.outcome === 'SETTLED'
          ? TransactionStatuses.SETTLED
          : TransactionStatuses.FAILED,
      // Keep the hash of the attempt when the chain adds nothing.
      settlementReference:
        result.settlementReference ?? row.settlementReference,
      failureDetail: result.failureDetail,
      // Spend counts against the day of the attempt, not of this check.
      completedAt: row.completedAt ?? now,
    });
    if (!completed) {
      return this.finishedElsewhere(row.id, context);
    }

    const authorization = await this.authorizations.findByPaymentRequestId(
      row.paymentRequestId,
    );
    if (authorization) {
      await this.authorizations.consume(authorization.id, now);
    }
    await this.recordOutcome(completed, context);
    return this.withDecisionEvidence(completed, context);
  }

  /** Budget, receipt, metrics and log for a `SETTLED` or `FAILED` payment. */
  private async recordOutcome(
    completed: TransactionRecord,
    context: SettlementContext,
  ): Promise<void> {
    const nextStatus = completed.status;
    if (this.budget) {
      if (nextStatus === TransactionStatuses.SETTLED) {
        await this.budget.commit(context.paymentRequestId);
      } else {
        await this.budget.release(context.paymentRequestId);
      }
    }

    if (nextStatus === TransactionStatuses.SETTLED && this.receipts) {
      await this.receipts.issue({
        workspaceId: context.workspaceId,
        agentId: context.agentId,
        paymentRequestId: context.paymentRequestId,
        transactionId: completed.id,
        requestFingerprint: context.requestFingerprint,
        policyVersion: context.policyVersion,
        policyHash: context.policyHash,
        decision: context.decision,
        reasonCodes: context.reasonCodes,
        approvalId: context.approvalId,
        settlementReference: completed.settlementReference,
        amountBaseUnits: context.amountBaseUnits,
        asset: context.asset,
        network: context.network,
        providerId: context.providerId,
        correlationId: context.correlationId,
      });
    }

    if (nextStatus === TransactionStatuses.SETTLED && this.webhooks) {
      void this.webhooks
        .dispatchEvent(context.workspaceId, 'payment.settled', {
          transactionId: completed.id,
          paymentRequestId: context.paymentRequestId,
          agentId: context.agentId,
          providerId: context.providerId,
          amountBaseUnits: context.amountBaseUnits,
          asset: context.asset,
          network: context.network,
          settlementReference: completed.settlementReference,
        })
        .catch(() => {});
    }

    // Automatic vault funding (when on): top the agent back up. Never blocks
    // or fails a settled payment.
    if (nextStatus === TransactionStatuses.SETTLED && this.vaultRefill) {
      void this.vaultRefill
        .request({ workspaceId: context.workspaceId, agentId: context.agentId })
        .catch((err: unknown) =>
          this.logger.warn(
            `Vault refill for agent ${context.agentId} not queued: ${err instanceof Error ? err.message : String(err)}`,
          ),
        );
    }

    if (this.serviceMetrics) {
      await this.serviceMetrics.recordOutcome({
        workspaceId: context.workspaceId,
        providerKey: context.providerId,
        outcome:
          nextStatus === TransactionStatuses.SETTLED ? 'SETTLED' : 'FAILED',
        at: completed.completedAt ?? new Date(),
      });
    }

    countPayment(
      nextStatus === TransactionStatuses.SETTLED ? 'SETTLED' : 'FAILED',
    );
    this.logger.log(
      formatGovernanceEvent({
        event:
          nextStatus === TransactionStatuses.SETTLED
            ? 'payment.settled'
            : 'payment.failed',
        workspaceId: completed.workspaceId,
        correlationId: completed.correlationId,
        decision: context.decision,
        reasonCodes: context.reasonCodes,
        paymentRequestId: completed.paymentRequestId,
        policyVersion: context.policyVersion,
        transactionId: completed.id,
        transactionStatus: completed.status,
      }),
    );
  }

  /** Another writer recorded the outcome first; report theirs. */
  private async finishedElsewhere(
    transactionId: string,
    context: SettlementContext,
  ): Promise<TransactionRecord> {
    const row = await this.transactions.findById(transactionId);
    if (!row) {
      throw new AppError(
        ErrorCodes.TRANSACTION_NOT_FOUND,
        'Transaction not found after settlement',
        404,
      );
    }
    return this.withDecisionEvidence(row, context);
  }

  async get(
    workspaceId: string,
    userSubject: string,
    transactionId: string,
  ): Promise<TransactionRecord> {
    await this.workspaceAccess.assertCan(
      userSubject,
      workspaceId,
      WorkspacePermissions.PAYMENTS_READ,
    );
    const row = await this.transactions.findById(transactionId);
    if (!row || row.workspaceId !== workspaceId) {
      throw new AppError(
        ErrorCodes.TRANSACTION_NOT_FOUND,
        'Transaction not found',
        404,
      );
    }
    return row;
  }

  async list(
    workspaceId: string,
    userSubject: string,
  ): Promise<TransactionRecord[]> {
    await this.workspaceAccess.assertCan(
      userSubject,
      workspaceId,
      WorkspacePermissions.PAYMENTS_READ,
    );
    return this.transactions.listByWorkspace(workspaceId);
  }

  private withDecisionEvidence(
    row: TransactionRecord,
    evidence: {
      decision: TransactionRecord['decision'];
      reasonCodes: readonly string[];
      policyVersion: number | null;
      policyHash: string | null;
      approvalId: string | null;
    },
  ): TransactionRecord {
    return {
      ...row,
      decision: row.decision ?? evidence.decision,
      reasonCodes:
        row.reasonCodes.length > 0
          ? row.reasonCodes
          : [...evidence.reasonCodes],
      policyVersion: row.policyVersion ?? evidence.policyVersion,
      policyHash: row.policyHash ?? evidence.policyHash,
      approvalId: row.approvalId ?? evidence.approvalId,
    };
  }

  /** Rechecks live agent, incident and policy state against the decision. */
  private async assertStillPermitted(
    context: SettlementContext,
    userSubject: string,
    approval: ApprovalWindow | null,
    now: Date,
  ): Promise<void> {
    const state = await this.governance.read({
      workspaceId: context.workspaceId,
      userSubject,
      agentId: context.agentId,
      providerId: context.providerId,
    });
    const denial = checkSettlementGuard({
      decision: context.decision,
      evaluatedAt: context.evaluatedAt,
      approvalDecidedAt: approval?.decidedAt ?? null,
      approvalExpiresAt: approval?.expiresAt ?? null,
      policyVersion: context.policyVersion,
      policyHash: context.policyHash,
      state,
      now,
    });
    if (!denial) {
      return;
    }
    throw new AppError(
      denial.kind === 'DECISION_STALE' && context.decision === Decisions.REVIEW
        ? ErrorCodes.APPROVAL_EXPIRED
        : ErrorCodes.PAYMENT_SETTLEMENT_DENIED,
      denial.message,
      409,
    );
  }

  /** Returns the approval's decision time and expiry, or null for ALLOW. */
  private async assertRegistryReady(context: SettlementContext): Promise<void> {
    const readiness = await this.registryReadiness.check({
      workspaceId: context.workspaceId,
      agentId: context.agentId,
      providerKey: context.providerId,
      policyVersion: context.policyVersion,
    });
    if (readiness.state === 'PENDING') {
      throw new AppError(
        ErrorCodes.CHAIN_SYNC_PENDING,
        `On-chain setup for this payment is still in progress; retry shortly. ${readiness.detail}`,
        409,
      );
    }
    if (readiness.state === 'FAILED') {
      throw new AppError(
        ErrorCodes.CHAIN_SYNC_FAILED,
        `On-chain setup for this payment failed. ${readiness.detail}`,
        409,
      );
    }
  }

  private async assertSettlementAllowed(
    context: {
      decision: string;
      approvalId: string | null;
      workspaceId: string;
    },
    now: Date,
  ): Promise<ApprovalWindow | null> {
    if (context.decision === Decisions.BLOCK) {
      throw new AppError(
        ErrorCodes.PAYMENT_SETTLEMENT_DENIED,
        'BLOCK decisions cannot settle',
        409,
      );
    }

    if (context.decision === Decisions.ALLOW) {
      return null;
    }

    if (context.decision === Decisions.REVIEW) {
      if (!context.approvalId) {
        throw new AppError(
          ErrorCodes.PAYMENT_SETTLEMENT_DENIED,
          'REVIEW decisions require an approved approval before settlement',
          409,
        );
      }
      const approval = await this.approvals.findById(context.approvalId);
      if (!approval || approval.workspaceId !== context.workspaceId) {
        throw new AppError(
          ErrorCodes.APPROVAL_NOT_FOUND,
          'Approval not found for REVIEW settlement',
          404,
        );
      }
      if (
        approval.status === ApprovalStatuses.PENDING &&
        approval.expiresAt.getTime() <= now.getTime()
      ) {
        throw new AppError(
          ErrorCodes.APPROVAL_EXPIRED,
          'Approval has expired and cannot authorize settlement',
          409,
        );
      }
      if (approval.status !== ApprovalStatuses.APPROVED) {
        throw new AppError(
          ErrorCodes.PAYMENT_SETTLEMENT_DENIED,
          `REVIEW settlement requires APPROVED approval (was ${approval.status})`,
          409,
        );
      }
      return { decidedAt: approval.decidedAt, expiresAt: approval.expiresAt };
    }

    throw new AppError(
      ErrorCodes.PAYMENT_SETTLEMENT_DENIED,
      `Unsupported decision ${context.decision}`,
      409,
    );
  }
}

function outcomeQuery(row: TransactionRecord) {
  return {
    workspaceId: row.workspaceId,
    providerId: row.providerId,
    paymentRequestId: row.paymentRequestId,
    agentId: row.agentId,
    amountBaseUnits: row.amountBaseUnits,
  };
}
