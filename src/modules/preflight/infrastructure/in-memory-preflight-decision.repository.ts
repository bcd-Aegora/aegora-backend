import { Inject, Injectable, Optional } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  APPROVAL_REPOSITORY,
  type ApprovalRepository,
} from '../../approvals/ports/approval.repository';
import { Decisions } from '../../policies/domain/decision';
import type { PreflightResult } from '../domain/preflight-result';
import type {
  PersistPreflightInput,
  PreflightDecisionRepository,
  StoredPreflight,
} from '../ports/preflight-decision.repository';

@Injectable()
export class InMemoryPreflightDecisionRepository implements PreflightDecisionRepository {
  private readonly byKey = new Map<string, StoredPreflight>();

  constructor(
    @Optional()
    @Inject(APPROVAL_REPOSITORY)
    private readonly approvals?: ApprovalRepository,
  ) {}

  clear(): void {
    this.byKey.clear();
  }

  async findByIdempotencyKey(
    workspaceId: string,
    agentId: string,
    idempotencyKey: string,
  ): Promise<StoredPreflight | null> {
    return this.byKey.get(key(workspaceId, agentId, idempotencyKey)) ?? null;
  }

  async persist(input: PersistPreflightInput): Promise<PreflightResult> {
    const requestId = randomUUID();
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
    };
    this.byKey.set(
      key(input.workspaceId, input.agentId, input.idempotencyKey),
      {
        requestId,
        workspaceId: input.workspaceId,
        agentId: input.agentId,
        idempotencyKey: input.idempotencyKey,
        requestFingerprint: input.requestFingerprint,
        result,
      },
    );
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
