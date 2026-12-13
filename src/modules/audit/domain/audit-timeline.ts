import type { Decision } from '../../policies/domain/decision';
import type { ProviderTrustSnapshot } from '../../policies/domain/evaluate-policy';
import type { ApprovalStatus } from '../../approvals/domain/approval-status';
import { formatAmount } from '../../payments/domain/format-amount';
import type { TransactionStatus } from '../../payments/domain/transaction-status';
import type { ReceiptAnchorStatus } from '../../receipts/domain/receipt-anchor-status';

export const AuditStepIds = {
  REQUEST: 'request',
  PREFLIGHT: 'preflight',
  APPROVAL: 'approval',
  PAYMENT: 'payment',
  RECEIPT: 'receipt',
} as const;

export type AuditStepId = (typeof AuditStepIds)[keyof typeof AuditStepIds];

export const AuditStepStates = {
  DONE: 'done',
  PENDING: 'pending',
  FAILED: 'failed',
  SKIPPED: 'skipped',
} as const;

export type AuditStepState =
  (typeof AuditStepStates)[keyof typeof AuditStepStates];

export type AuditTimelineInput = {
  paymentRequest: {
    id: string;
    workspaceId: string;
    agentId: string;
    amountBaseUnits: string;
    asset: string;
    network: string;
    providerId: string;
    requestFingerprint: string;
    correlationId: string | null;
    createdAt: Date;
  };
  decision: {
    decision: Decision;
    reasonCodes: readonly string[];
    policyVersion: number;
    policyHash: string;
    evaluatedAt: Date;
    trustEvidence?: ProviderTrustSnapshot | null;
  } | null;
  approval: {
    id: string;
    status: ApprovalStatus;
    decidedBySubject: string | null;
    decidedAt: Date | null;
    expiresAt: Date;
    createdAt: Date;
  } | null;
  transaction: {
    id: string;
    status: TransactionStatus;
    settlementReference: string | null;
    failureDetail: string | null;
    submittedAt: Date | null;
    completedAt: Date | null;
    createdAt: Date;
  } | null;
  receipt: {
    id: string;
    receiptHash: string;
    anchorStatus: ReceiptAnchorStatus;
    anchorReference: string | null;
    anchorDetail: string | null;
    anchoredAt: Date | null;
    createdAt: Date;
  } | null;
};

export type AuditTimelineStep = {
  id: AuditStepId;
  state: AuditStepState;
  title: string;
  occurredAt: Date | null;
  summary: string;
};

export type AuditTimeline = {
  paymentRequestId: string;
  workspaceId: string;
  agentId: string;
  correlationId: string | null;
  amountBaseUnits: string;
  asset: string;
  network: string;
  providerId: string;
  requestFingerprint: string;
  decision: Decision | null;
  reasonCodes: readonly string[];
  policyVersion: number | null;
  policyHash: string | null;
  steps: readonly AuditTimelineStep[];
};

/** Pure reconstruction of PRD F13: request → preflight → approval → payment → receipt. */
export function buildAuditTimeline(input: AuditTimelineInput): AuditTimeline {
  const {
    paymentRequest: pr,
    decision,
    approval,
    transaction,
    receipt,
  } = input;
  const steps: AuditTimelineStep[] = [
    {
      id: AuditStepIds.REQUEST,
      state: AuditStepStates.DONE,
      title: 'Request received',
      occurredAt: pr.createdAt,
      summary: `${formatAmount(pr.amountBaseUnits, pr.asset)} to ${pr.providerId} on ${pr.network}`,
    },
  ];

  if (!decision) {
    steps.push({
      id: AuditStepIds.PREFLIGHT,
      state: AuditStepStates.PENDING,
      title: 'Preflight',
      occurredAt: null,
      summary: 'No policy decision recorded yet.',
    });
  } else {
    const blocked = decision.decision === 'BLOCK';
    const reasonSummary =
      decision.reasonCodes.length > 0
        ? decision.reasonCodes.join(', ')
        : `Policy v${decision.policyVersion}`;
    const trustSummary = formatTrustEvidenceSummary(decision.trustEvidence);
    steps.push({
      id: AuditStepIds.PREFLIGHT,
      state: blocked ? AuditStepStates.FAILED : AuditStepStates.DONE,
      title: `Preflight: ${decision.decision}`,
      occurredAt: decision.evaluatedAt,
      summary: trustSummary
        ? `${reasonSummary}. Trust: ${trustSummary}`
        : reasonSummary,
    });
  }

  const isReview = decision?.decision === 'REVIEW';
  if (!isReview) {
    steps.push({
      id: AuditStepIds.APPROVAL,
      state: AuditStepStates.SKIPPED,
      title: 'Human approval',
      occurredAt: null,
      summary: 'Not required for this decision.',
    });
  } else if (!approval) {
    steps.push({
      id: AuditStepIds.APPROVAL,
      state: AuditStepStates.PENDING,
      title: 'Waiting for a reviewer',
      occurredAt: null,
      summary: 'REVIEW decision has no approval row yet.',
    });
  } else {
    steps.push({
      id: AuditStepIds.APPROVAL,
      state: approvalState(approval.status),
      title: approvalTitle(approval.status),
      occurredAt: approval.decidedAt ?? approval.createdAt,
      summary: approval.decidedBySubject
        ? `${approval.status} by ${approval.decidedBySubject}`
        : approval.status,
    });
  }

  if (!transaction) {
    steps.push({
      id: AuditStepIds.PAYMENT,
      state: AuditStepStates.SKIPPED,
      title: 'Payment',
      occurredAt: null,
      summary: 'No settlement attempted.',
    });
  } else {
    steps.push({
      id: AuditStepIds.PAYMENT,
      state: paymentState(transaction.status),
      title: 'Payment',
      occurredAt:
        transaction.completedAt ??
        transaction.submittedAt ??
        transaction.createdAt,
      summary:
        transaction.settlementReference ??
        transaction.failureDetail ??
        transaction.status,
    });
  }

  if (!receipt) {
    steps.push({
      id: AuditStepIds.RECEIPT,
      state: AuditStepStates.SKIPPED,
      title: 'Receipt and evidence',
      occurredAt: null,
      summary: 'No receipt issued (settle must reach SETTLED).',
    });
  } else {
    steps.push({
      id: AuditStepIds.RECEIPT,
      state:
        receipt.anchorStatus === 'FAILED'
          ? AuditStepStates.FAILED
          : AuditStepStates.DONE,
      title: 'Receipt and evidence',
      occurredAt: receipt.anchoredAt ?? receipt.createdAt,
      summary: receiptSummary(receipt),
    });
  }

  return {
    paymentRequestId: pr.id,
    workspaceId: pr.workspaceId,
    agentId: pr.agentId,
    correlationId: pr.correlationId,
    amountBaseUnits: pr.amountBaseUnits,
    asset: pr.asset,
    network: pr.network,
    providerId: pr.providerId,
    requestFingerprint: pr.requestFingerprint,
    decision: decision?.decision ?? null,
    reasonCodes: decision?.reasonCodes ?? [],
    policyVersion: decision?.policyVersion ?? null,
    policyHash: decision?.policyHash ?? null,
    steps,
  };
}

function approvalState(status: ApprovalStatus): AuditStepState {
  switch (status) {
    case 'PENDING':
      return AuditStepStates.PENDING;
    case 'APPROVED':
      return AuditStepStates.DONE;
    case 'REJECTED':
    case 'EXPIRED':
      return AuditStepStates.FAILED;
    default:
      return AuditStepStates.PENDING;
  }
}

function approvalTitle(status: ApprovalStatus): string {
  switch (status) {
    case 'PENDING':
      return 'Waiting for a reviewer';
    case 'APPROVED':
      return 'Approved by a reviewer';
    case 'REJECTED':
      return 'Rejected by a reviewer';
    case 'EXPIRED':
      return 'Approval expired';
    default:
      return 'Human approval';
  }
}

function paymentState(status: TransactionStatus): AuditStepState {
  switch (status) {
    case 'SETTLED':
      return AuditStepStates.DONE;
    case 'FAILED':
      return AuditStepStates.FAILED;
    case 'CREATED':
    case 'SUBMITTED':
    case 'UNCERTAIN':
      return AuditStepStates.PENDING;
    default:
      return AuditStepStates.PENDING;
  }
}

function receiptSummary(
  receipt: NonNullable<AuditTimelineInput['receipt']>,
): string {
  const parts = [`hash ${receipt.receiptHash}`];
  if (receipt.anchorStatus === 'ANCHORED' && receipt.anchorReference) {
    parts.push(`anchor ${receipt.anchorReference}`);
  } else if (receipt.anchorStatus === 'UNANCHORED') {
    parts.push('unanchored');
  } else if (receipt.anchorStatus === 'FAILED') {
    parts.push(receipt.anchorDetail ?? 'anchor failed');
  }
  return parts.join(' · ');
}

function formatTrustEvidenceSummary(
  trust: ProviderTrustSnapshot | null | undefined,
): string | null {
  if (!trust) {
    return null;
  }
  return [
    `admin=${trust.adminVerified ? 'yes' : 'no'}`,
    `ownership=${trust.ownershipBound ? 'bound' : 'unbound'}`,
    `settled=${trust.settledCount}`,
    `failed=${trust.failedCount}`,
  ].join(', ');
}
