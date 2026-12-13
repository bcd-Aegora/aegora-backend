import { Inject, Injectable, Optional } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AppError } from '../../../app/errors/app-error';
import { ErrorCodes } from '../../../app/errors/error-codes';
import {
  APPROVAL_REPOSITORY,
  type ApprovalRepository,
} from '../../approvals/ports/approval.repository';
import { ApprovalStatuses } from '../../approvals/domain/approval-status';
import { Decisions, type Decision } from '../../policies/domain/decision';
import { noDecisions, type DecisionCounts } from '../domain/decision-counts';
import type { PreflightResult } from '../domain/preflight-result';
import {
  repeatMatch,
  type PriorAttempt,
  type RepeatIdentity,
} from '../domain/repeat-request';
import type {
  PersistPreflightInput,
  PreflightDecisionRepository,
  StoredPreflight,
} from '../ports/preflight-decision.repository';

type RiskRow = {
  workspaceId: string;
  agentId: string;
  providerId: string;
  amountBaseUnits: string;
  payToSnapshot: string | null;
  requestFingerprint: string;
  createdAt: Date;
  decision: Decision;
  approvalId: string | null;
  orderId: string | null;
  policyVersion: number;
};

@Injectable()
export class InMemoryPreflightDecisionRepository implements PreflightDecisionRepository {
  private readonly byKey = new Map<string, StoredPreflight>();
  private readonly riskRows: RiskRow[] = [];
  /** Coalesce concurrent persist calls for the same idempotency key. */
  private readonly inflight = new Map<string, Promise<PreflightResult>>();

  constructor(
    @Optional()
    @Inject(APPROVAL_REPOSITORY)
    private readonly approvals?: ApprovalRepository,
  ) {}

  clear(): void {
    this.byKey.clear();
    this.riskRows.length = 0;
    this.inflight.clear();
  }

  async findByIdempotencyKey(
    workspaceId: string,
    agentId: string,
    idempotencyKey: string,
  ): Promise<StoredPreflight | null> {
    return this.byKey.get(key(workspaceId, agentId, idempotencyKey)) ?? null;
  }

  /** Earlier requests for the same purchase. No transaction ledger here. */
  async findPriorAttempts(
    lookup: RepeatIdentity & { workspaceId: string; agentId: string },
  ): Promise<PriorAttempt[]> {
    const match = Object.entries(repeatMatch(lookup)) as [
      keyof RiskRow,
      string | null,
    ][];
    const rows = this.riskRows.filter(
      (row) =>
        row.workspaceId === lookup.workspaceId &&
        row.agentId === lookup.agentId &&
        match.every(([field, value]) => row[field] === value),
    );
    return Promise.all(
      rows.map(async (row) => ({
        decision: row.decision,
        policyVersion: row.policyVersion,
        evaluatedAt: row.createdAt,
        approval:
          row.approvalId && this.approvals
            ? await this.approvals.findById(row.approvalId)
            : null,
        transactionStatus: null,
      })),
    );
  }

  /** Used by {@link InMemoryRiskAdapter} for velocity windows. */
  countCreatedSince(workspaceId: string, agentId: string, since: Date): number {
    const sinceMs = since.getTime();
    let count = 0;
    for (const row of this.byKey.values()) {
      if (
        row.workspaceId === workspaceId &&
        row.agentId === agentId &&
        new Date(row.result.evaluatedAt).getTime() >= sinceMs
      ) {
        count += 1;
      }
    }
    return count;
  }

  async countByDecision(
    workspaceId: string,
    from: Date,
    to: Date,
  ): Promise<DecisionCounts> {
    const counts = noDecisions();
    for (const row of this.riskRows) {
      if (
        row.workspaceId === workspaceId &&
        row.createdAt >= from &&
        row.createdAt < to
      ) {
        counts[row.decision] += 1;
      }
    }
    return counts;
  }

  /** Most recent accepted request for material amount/recipient checks. */
  async findRelatedPrior(input: {
    workspaceId: string;
    agentId: string;
    providerId: string;
    since: Date;
  }): Promise<RiskRow | null> {
    const sinceMs = input.since.getTime();
    let best: RiskRow | null = null;
    for (const row of this.riskRows) {
      if (
        row.workspaceId !== input.workspaceId ||
        row.agentId !== input.agentId ||
        row.providerId !== input.providerId ||
        row.createdAt.getTime() < sinceMs
      ) {
        continue;
      }
      if (!(await this.wasAccepted(row))) {
        continue;
      }
      // Rows are in insertion order, so on a timestamp tie the later one wins.
      if (!best || row.createdAt.getTime() >= best.createdAt.getTime()) {
        best = row;
      }
    }
    return best;
  }

  private async wasAccepted(row: RiskRow): Promise<boolean> {
    if (row.decision === Decisions.ALLOW) {
      return true;
    }
    if (!row.approvalId || !this.approvals) {
      return false;
    }
    const approval = await this.approvals.findById(row.approvalId);
    return approval?.status === ApprovalStatuses.APPROVED;
  }

  async persist(input: PersistPreflightInput): Promise<PreflightResult> {
    const mapKey = key(input.workspaceId, input.agentId, input.idempotencyKey);
    const existing = this.returnExistingOrThrow(mapKey, input);
    if (existing) {
      return existing;
    }

    const pending = this.inflight.get(mapKey);
    if (pending) {
      await pending;
      const after = this.returnExistingOrThrow(mapKey, input);
      if (after) {
        return after;
      }
      throw new AppError(
        ErrorCodes.INTERNAL_ERROR,
        'Idempotency conflict could not be resolved',
        500,
      );
    }

    const work = this.createAndStore(mapKey, input);
    this.inflight.set(mapKey, work);
    try {
      return await work;
    } finally {
      this.inflight.delete(mapKey);
    }
  }

  private returnExistingOrThrow(
    mapKey: string,
    input: PersistPreflightInput,
  ): PreflightResult | null {
    const existing = this.byKey.get(mapKey);
    if (!existing) {
      return null;
    }
    if (existing.requestFingerprint !== input.requestFingerprint) {
      throw new AppError(
        ErrorCodes.IDEMPOTENCY_KEY_REUSE,
        'Idempotency key was reused with a different payment request',
        409,
      );
    }
    return existing.result;
  }

  private async createAndStore(
    mapKey: string,
    input: PersistPreflightInput,
  ): Promise<PreflightResult> {
    const requestId = input.paymentRequestId?.trim()
      ? input.paymentRequestId.trim()
      : randomUUID();
    const decisionId = randomUUID();
    let approvalId: string | null = null;

    if (
      input.decision === Decisions.REVIEW &&
      input.approvalExpiresAt &&
      this.approvals
    ) {
      const approval = await this.approvals.create({
        workspaceId: input.workspaceId,
        agentId: input.agentId,
        paymentRequestId: requestId,
        policyDecisionId: decisionId,
        amountBaseUnits: input.amountBaseUnits,
        asset: input.asset,
        network: input.network,
        providerId: input.providerId,
        category: input.category,
        reasonCodes: input.reasonCodes,
        policyVersion: input.policyVersion,
        policyHash: input.policyHash,
        expiresAt: input.approvalExpiresAt,
      });
      approvalId = approval.id;
    } else if (input.decision === Decisions.REVIEW && input.approvalExpiresAt) {
      approvalId = randomUUID();
    }

    const result: PreflightResult = {
      requestId,
      decisionId,
      decision: input.decision,
      reasonCodes: [...input.reasonCodes],
      policyId: input.policyId,
      policyVersion: input.policyVersion,
      policyHash: input.policyHash,
      approvalId,
      evaluatedAt: input.evaluatedAt.toISOString(),
      correlationId: input.correlationId,
      trustEvidence: { ...input.trustEvidence },
    };
    this.byKey.set(mapKey, {
      requestId,
      workspaceId: input.workspaceId,
      agentId: input.agentId,
      idempotencyKey: input.idempotencyKey,
      requestFingerprint: input.requestFingerprint,
      result,
    });
    this.riskRows.push({
      workspaceId: input.workspaceId,
      agentId: input.agentId,
      providerId: input.providerId,
      amountBaseUnits: input.amountBaseUnits,
      payToSnapshot: input.payToSnapshot,
      requestFingerprint: input.requestFingerprint,
      createdAt: input.evaluatedAt,
      decision: input.decision,
      approvalId,
      orderId: input.orderId,
      policyVersion: input.policyVersion,
    });
    if (approvalId) input.onApprovalCreated?.(approvalId);
    return result;
  }
}

function key(
  workspaceId: string,
  agentId: string,
  idempotencyKey: string,
): string {
  return `${workspaceId}::${agentId}::${idempotencyKey}`;
}
