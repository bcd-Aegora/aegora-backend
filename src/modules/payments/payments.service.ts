import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  getAddress,
  verifyTypedData,
  ZeroAddress,
  ZeroHash,
  type TypedDataField,
} from 'ethers';
import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';
import { formatGovernanceEvent } from '../../app/observability/governance-event-log';
import {
  CHAIN_PORT,
  type ChainPort,
} from '../../infrastructure/blockchain/chain.port';
import {
  toAgentBytes32,
  toPaymentBytes32,
  toProviderBytes32,
  toWorkspaceBytes32,
  normalizePolicyHash,
} from '../../infrastructure/blockchain/chain-ids';
import {
  APPROVAL_REPOSITORY,
  type ApprovalRepository,
} from '../approvals/ports/approval.repository';
import { ApprovalStatuses } from '../approvals/domain/approval-status';
import type { WorkspaceAccess } from '../identity/ports/workspace-access.port';
import { WORKSPACE_ACCESS } from '../identity/ports/workspace-access.port';
import { WorkspacePermissions } from '../identity/workspace-permissions';
import { Decisions } from '../policies/domain/decision';
import {
  SERVICE_METRICS_PORT,
  type ServiceMetricsPort,
} from '../providers/ports/service-metrics.port';
import { ReceiptsService } from '../receipts/receipts.service';
import { BUDGET_PORT, type BudgetPort } from '../risk/ports/budget.port';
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
  PAYMENT_AUTHORIZATION_PORT,
  type PaymentAuthorizationPort,
} from './ports/payment-authorization.port';
import {
  PAYMENT_MANAGER_PORT,
  type PaymentManagerPort,
} from './ports/payment-manager.port';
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
import { toBytes32Id } from './infrastructure/payment-manager-encoding';
import {
  TRANSACTION_REPOSITORY,
  type TransactionRepository,
} from './ports/transaction.repository';

/** Bound authorization TTL after settle is requested (off-chain gate). */
const AUTHORIZATION_TTL_MS = 15 * 60 * 1000;
const PAYMENT_APPROVAL_TYPES: Record<string, TypedDataField[]> = {
  PaymentApproval: [
    { name: 'paymentId', type: 'bytes32' },
    { name: 'workspaceId', type: 'bytes32' },
    { name: 'agentId', type: 'bytes32' },
    { name: 'providerId', type: 'bytes32' },
    { name: 'payTo', type: 'address' },
    { name: 'asset', type: 'address' },
    { name: 'amountBaseUnits', type: 'uint256' },
    { name: 'policyHash', type: 'bytes32' },
    { name: 'policyVersion', type: 'uint64' },
    { name: 'requestFingerprint', type: 'bytes32' },
    { name: 'hook', type: 'address' },
    { name: 'hookDataHash', type: 'bytes32' },
    { name: 'expiresAt', type: 'uint64' },
  ],
};

export type PaymentApprovalTypedData = {
  domain: {
    name: 'AegoraPaymentManager';
    version: '2';
    chainId: number;
    verifyingContract: string;
  };
  types: typeof PAYMENT_APPROVAL_TYPES;
  primaryType: 'PaymentApproval';
  message: Record<string, string>;
};

export type SettlePaymentCommand = {
  workspaceId: string;
  userSubject: string;
  paymentRequestId: string;
  now?: Date;
};

export type ReconcilePaymentCommand = {
  workspaceId: string;
  userSubject: string;
  transactionId: string;
  now?: Date;
};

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
    @Optional() @Inject(BUDGET_PORT) private readonly budget?: BudgetPort,
    @Optional() private readonly receipts?: ReceiptsService,
    @Optional()
    @Inject(SERVICE_METRICS_PORT)
    private readonly serviceMetrics?: ServiceMetricsPort,
    @Optional() @Inject(CHAIN_PORT) private readonly chain?: ChainPort,
    @Optional() private readonly config?: ConfigService,
  ) {}

  async settle(command: SettlePaymentCommand): Promise<TransactionRecord> {
    await this.workspaceAccess.assertCan(
      command.userSubject,
      command.workspaceId,
      WorkspacePermissions.PAYMENTS_EXECUTE,
    );
    this.assertProductionSettlementConfigured();

    const existing = await this.transactions.findByPaymentRequestId(
      command.paymentRequestId,
    );
    const context = await this.settlementContexts.findByPaymentRequestId(
      command.paymentRequestId,
    );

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
    const approvalGate = await this.assertSettlementAllowed(context, now);
    await this.assertStillPermitted(
      context,
      command.userSubject,
      approvalGate.approvalDecidedAt,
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

    const assetAddress = await this.assetResolver.resolve(
      context.asset,
      context.network,
    );
    await this.assertOnChainPaymentAvailable(context, assetAddress);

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

    const expiresAt =
      approvalGate.authorizationExpiresAt ??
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

    const bound = {
      paymentId: context.paymentRequestId,
      agentId: context.agentId,
      payTo,
      assetAddress,
      amountBaseUnits: context.amountBaseUnits,
    };

    await this.paymentManager.authorize({
      ...bound,
      workspaceId: context.workspaceId,
      providerId: context.providerId,
      network: context.network,
      policyHash: context.policyHash,
      policyVersion: context.policyVersion,
      approvalRef: context.approvalId,
      requestFingerprint: context.requestFingerprint,
      requiresApproval: context.decision === Decisions.REVIEW,
      ...(context.decision === Decisions.REVIEW
        ? await this.getApprovalSignatureBundle(context, command.workspaceId)
        : { approvers: [], approverSignatures: [] }),
      // The stored expiry keeps a retry identical to the first attempt.
      expiresAt: authorization.expiresAt,
      now,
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
    if (!submitted) {
      throw new AppError(
        ErrorCodes.TRANSACTION_NOT_FOUND,
        'Transaction not found',
        404,
      );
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

  private assertProductionSettlementConfigured(): void {
    if (this.config?.get<string>('NODE_ENV') !== 'production') {
      return;
    }

    const missing: string[] = [];
    if (this.paymentManager.mode() !== 'rpc') {
      missing.push('PAYMENT_MANAGER_MODE=rpc');
    }
    if (this.config.get<string>('CHAIN_ADAPTER') !== 'ethers') {
      missing.push('CHAIN_ADAPTER=ethers');
    }
    if (this.config.get<string>('EVIDENCE_ANCHOR_MODE') !== 'rpc') {
      missing.push('EVIDENCE_ANCHOR_MODE=rpc');
    }
    if (missing.length > 0) {
      throw new AppError(
        ErrorCodes.PAYMENT_MANAGER_DENIED,
        `Production Agent Transaction settlement is disabled until ${missing.join(', ')} is configured`,
        503,
      );
    }
  }

  async getApprovalSigningData(
    workspaceId: string,
    userSubject: string,
    approvalId: string,
  ): Promise<{
    typedData: PaymentApprovalTypedData;
    threshold: number;
    collected: string[];
  }> {
    await this.workspaceAccess.assertCan(
      userSubject,
      workspaceId,
      WorkspacePermissions.APPROVALS_DECIDE,
    );
    const approval = await this.requireApprovedApproval(
      workspaceId,
      approvalId,
    );
    const context = await this.requireApprovalContext(
      approval.paymentRequestId,
    );
    const typedData = await this.createPaymentApprovalTypedData(
      context,
      approval.expiresAt,
    );
    const threshold = await this.requireChain().getWorkspaceApprovalThreshold(
      context.workspaceId,
    );
    if (threshold < 1 || threshold > 16) {
      throw new AppError(
        ErrorCodes.PAYMENT_MANAGER_DENIED,
        'Workspace on-chain approval threshold is not configured correctly',
        409,
      );
    }
    const signatures = await this.approvals.listSignatures(approvalId);
    return {
      typedData,
      threshold,
      collected: signatures.map((entry) => entry.signerAddress),
    };
  }

  private async assertOnChainPaymentAvailable(
    context: SettlementContext,
    asset: string,
  ): Promise<void> {
    if (this.paymentManager.mode() !== 'rpc') {
      return;
    }
    const chain = this.requireChain();
    const target = await chain.getSettlementTarget();
    if (target.asset.toLowerCase() !== asset.toLowerCase()) {
      throw new AppError(
        ErrorCodes.PAYMENT_MANAGER_MISMATCH,
        'Payment asset does not match the configured on-chain settlement asset',
        409,
      );
    }
    if (!(await chain.isAssetAllowed(asset))) {
      throw new AppError(
        ErrorCodes.PAYMENT_SETTLEMENT_DENIED,
        'Payment asset is not allowlisted on chain',
        409,
      );
    }
    const limit = await chain.getAgentAssetLimit(context.agentId, asset);
    if (!limit.configured) {
      throw new AppError(
        ErrorCodes.PAYMENT_SETTLEMENT_DENIED,
        'Agent has no on-chain spending limits configured for this asset',
        409,
      );
    }
    const amount = BigInt(context.amountBaseUnits);
    if (amount > limit.hardLimitBaseUnits) {
      throw new AppError(
        ErrorCodes.PAYMENT_SETTLEMENT_DENIED,
        'Payment exceeds the on-chain Hard Limit',
        409,
      );
    }
    if (
      amount > limit.autonomousLimitBaseUnits &&
      context.decision !== Decisions.REVIEW
    ) {
      throw new AppError(
        ErrorCodes.PAYMENT_SETTLEMENT_DENIED,
        'Payment exceeds the on-chain Autonomous Limit and requires Human Approval',
        409,
      );
    }
    if ((await chain.getVaultBalance(context.agentId, asset)) < amount) {
      throw new AppError(
        ErrorCodes.PAYMENT_SETTLEMENT_DENIED,
        'Agent has insufficient SpendVault balance',
        409,
      );
    }
    const dailyLimit = await chain.getDailyLimit(context.agentId, asset);
    const spentToday = await chain.getSpentToday(context.agentId, asset);
    if (dailyLimit === 0n || spentToday + amount > dailyLimit) {
      throw new AppError(
        ErrorCodes.PAYMENT_SETTLEMENT_DENIED,
        'Payment exceeds the remaining on-chain daily spending limit',
        409,
      );
    }
  }

  async submitApprovalSignature(input: {
    workspaceId: string;
    userSubject: string;
    approvalId: string;
    signerAddress: string;
    signature: string;
  }): Promise<{ collected: number; threshold: number }> {
    await this.workspaceAccess.assertCan(
      input.userSubject,
      input.workspaceId,
      WorkspacePermissions.APPROVALS_DECIDE,
    );
    const approval = await this.requireApprovedApproval(
      input.workspaceId,
      input.approvalId,
    );
    const context = await this.requireApprovalContext(
      approval.paymentRequestId,
    );
    const typedData = await this.createPaymentApprovalTypedData(
      context,
      approval.expiresAt,
    );
    let signerAddress: string;
    try {
      signerAddress = getAddress(input.signerAddress).toLowerCase();
    } catch {
      throw new AppError(
        ErrorCodes.VALIDATION_ERROR,
        'Approver wallet address is invalid',
        400,
      );
    }
    if (
      !(await this.requireChain().isWorkspaceApprover(
        context.workspaceId,
        signerAddress,
      ))
    ) {
      throw new AppError(
        ErrorCodes.FORBIDDEN,
        'Wallet is not an active Workspace Approver on chain',
        403,
      );
    }

    let recovered: string;
    try {
      recovered = verifyTypedData(
        typedData.domain,
        typedData.types,
        typedData.message,
        input.signature,
      ).toLowerCase();
    } catch {
      throw new AppError(
        ErrorCodes.VALIDATION_ERROR,
        'Signature is not a valid EIP-712 signature for this payment',
        400,
      );
    }
    if (recovered !== signerAddress) {
      throw new AppError(
        ErrorCodes.VALIDATION_ERROR,
        'Signature does not match the claimed approver wallet',
        400,
      );
    }

    const existing = (
      await this.approvals.listSignatures(input.approvalId)
    ).find((entry) => entry.signerAddress === signerAddress);
    if (
      existing &&
      existing.signature.toLowerCase() !== input.signature.toLowerCase()
    ) {
      throw new AppError(
        ErrorCodes.PAYMENT_SETTLEMENT_DENIED,
        'This approver has already submitted a different signature',
        409,
      );
    }
    const saved = await this.approvals.addSignature({
      approvalId: input.approvalId,
      signerAddress,
      signature: input.signature,
    });
    if (saved.signature.toLowerCase() !== input.signature.toLowerCase()) {
      throw new AppError(
        ErrorCodes.PAYMENT_SETTLEMENT_DENIED,
        'This approver has already submitted a different signature',
        409,
      );
    }
    const signatures = await this.approvals.listSignatures(input.approvalId);
    const threshold = await this.requireChain().getWorkspaceApprovalThreshold(
      context.workspaceId,
    );
    return { collected: signatures.length, threshold };
  }

  private async getApprovalSignatureBundle(
    context: SettlementContext,
    workspaceId: string,
  ): Promise<{ approvers: string[]; approverSignatures: string[] }> {
    if (this.paymentManager.mode() !== 'rpc') {
      return { approvers: [], approverSignatures: [] };
    }

    if (!context.approvalId || context.workspaceId !== workspaceId) {
      throw new AppError(
        ErrorCodes.PAYMENT_SETTLEMENT_DENIED,
        'Human approval is required before this payment can be authorized',
        409,
      );
    }
    const approval = await this.requireApprovedApproval(
      workspaceId,
      context.approvalId,
    );
    const entries = await this.approvals.listSignatures(approval.id);
    const threshold =
      await this.requireChain().getWorkspaceApprovalThreshold(workspaceId);
    if (threshold < 1 || entries.length < threshold) {
      throw new AppError(
        ErrorCodes.PAYMENT_SETTLEMENT_DENIED,
        `On-chain approval threshold not met (${entries.length}/${threshold} signatures)`,
        409,
      );
    }
    if (entries.length > 16) {
      throw new AppError(
        ErrorCodes.PAYMENT_SETTLEMENT_DENIED,
        'The on-chain approver limit has been exceeded',
        409,
      );
    }
    const sorted = [...entries].sort((a, b) =>
      a.signerAddress
        .toLowerCase()
        .localeCompare(b.signerAddress.toLowerCase()),
    );
    return {
      approvers: sorted.map((entry) => getAddress(entry.signerAddress)),
      approverSignatures: sorted.map((entry) => entry.signature),
    };
  }

  private async requireApprovedApproval(
    workspaceId: string,
    approvalId: string,
  ) {
    const approval = await this.approvals.findById(approvalId);
    if (!approval || approval.workspaceId !== workspaceId) {
      throw new AppError(
        ErrorCodes.APPROVAL_NOT_FOUND,
        'Approval not found',
        404,
      );
    }
    if (approval.status !== ApprovalStatuses.APPROVED) {
      throw new AppError(
        ErrorCodes.APPROVAL_NOT_PENDING,
        'The off-chain approval must be approved before collecting wallet signatures',
        409,
      );
    }
    if (approval.expiresAt.getTime() <= Date.now()) {
      throw new AppError(
        ErrorCodes.APPROVAL_EXPIRED,
        'Approval has expired and cannot authorize settlement',
        409,
      );
    }
    return approval;
  }

  private async requireApprovalContext(paymentRequestId: string) {
    const context =
      await this.settlementContexts.findByPaymentRequestId(paymentRequestId);
    if (!context || context.decision !== Decisions.REVIEW) {
      throw new AppError(
        ErrorCodes.PAYMENT_SETTLEMENT_DENIED,
        'Approval does not refer to a live REVIEW payment request',
        409,
      );
    }
    return context;
  }

  private async createPaymentApprovalTypedData(
    context: SettlementContext,
    expiresAt: Date,
  ): Promise<PaymentApprovalTypedData> {
    if (this.paymentManager.mode() !== 'rpc') {
      throw new AppError(
        ErrorCodes.PAYMENT_MANAGER_DENIED,
        'Wallet signatures are available only for on-chain PaymentManager mode',
        409,
      );
    }
    const chain = this.requireChain();
    const target = await chain.getSettlementTarget();
    const asset = await this.assetResolver.resolve(
      context.asset,
      context.network,
    );
    if (asset.toLowerCase() !== target.asset.toLowerCase()) {
      throw new AppError(
        ErrorCodes.PAYMENT_MANAGER_MISMATCH,
        'Payment asset does not match the configured on-chain settlement asset',
        409,
      );
    }
    const payTo = await this.payToResolver.resolve(
      context.workspaceId,
      context.providerId,
    );
    if (recipientChanged(context.payToSnapshot, payTo)) {
      throw new AppError(
        ErrorCodes.PAYMENT_SETTLEMENT_DENIED,
        'Payment recipient changed after preflight; run preflight again',
        409,
      );
    }
    const domain = await chain.getPaymentApprovalDomain();
    const expiresAtSeconds = Math.floor(expiresAt.getTime() / 1000);
    if (BigInt(expiresAtSeconds) <= (await chain.getBlockTimestamp())) {
      throw new AppError(
        ErrorCodes.APPROVAL_EXPIRED,
        'Approval has expired on the configured chain',
        409,
      );
    }
    const message = {
      paymentId: toPaymentBytes32(context.paymentRequestId),
      workspaceId: toWorkspaceBytes32(context.workspaceId),
      agentId: toAgentBytes32(context.agentId),
      providerId: toProviderBytes32(context.providerId),
      payTo: getAddress(payTo),
      asset: getAddress(asset),
      amountBaseUnits: context.amountBaseUnits,
      policyHash: normalizePolicyHash(context.policyHash),
      policyVersion: String(context.policyVersion),
      requestFingerprint: toBytes32Id(context.requestFingerprint),
      hook: ZeroAddress,
      hookDataHash: ZeroHash,
      expiresAt: String(expiresAtSeconds),
    };
    return {
      domain: {
        name: 'AegoraPaymentManager',
        version: '2',
        chainId: domain.chainId,
        verifyingContract: getAddress(domain.verifyingContract),
      },
      types: PAYMENT_APPROVAL_TYPES,
      primaryType: 'PaymentApproval',
      message,
    };
  }

  private requireChain(): ChainPort {
    if (!this.chain) {
      throw new AppError(
        ErrorCodes.PAYMENT_MANAGER_DENIED,
        'Blockchain adapter is unavailable for on-chain approver signatures',
        503,
      );
    }
    return this.chain;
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
    if (!this.payments.findOutcome) {
      throw new AppError(
        ErrorCodes.PAYMENT_RECONCILIATION_UNAVAILABLE,
        'This payment adapter keeps no record to reconcile against',
        409,
      );
    }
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

    const result = await this.payments.findOutcome({
      paymentRequestId: row.paymentRequestId,
      agentId: row.agentId,
      amountBaseUnits: row.amountBaseUnits,
    });
    if (result.outcome === 'UNKNOWN') {
      return this.withDecisionEvidence(row, context);
    }

    const now = command.now ?? new Date();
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

    if (this.serviceMetrics) {
      await this.serviceMetrics.recordOutcome({
        workspaceId: context.workspaceId,
        providerKey: context.providerId,
        outcome:
          nextStatus === TransactionStatuses.SETTLED ? 'SETTLED' : 'FAILED',
        at: completed.completedAt ?? new Date(),
      });
    }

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
    approvalDecidedAt: Date | null,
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
      approvalDecidedAt,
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

  /** Fixes the signature expiry for REVIEW payments before approver signing. */
  private async assertSettlementAllowed(
    context: {
      decision: string;
      approvalId: string | null;
      workspaceId: string;
    },
    now: Date,
  ): Promise<{
    approvalDecidedAt: Date | null;
    authorizationExpiresAt: Date | null;
  }> {
    if (context.decision === Decisions.BLOCK) {
      throw new AppError(
        ErrorCodes.PAYMENT_SETTLEMENT_DENIED,
        'BLOCK decisions cannot settle',
        409,
      );
    }

    if (context.decision === Decisions.ALLOW) {
      return { approvalDecidedAt: null, authorizationExpiresAt: null };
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
      if (approval.expiresAt.getTime() <= now.getTime()) {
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
      return {
        approvalDecidedAt: approval.decidedAt,
        authorizationExpiresAt: approval.expiresAt,
      };
    }

    throw new AppError(
      ErrorCodes.PAYMENT_SETTLEMENT_DENIED,
      `Unsupported decision ${context.decision}`,
      409,
    );
  }
}
