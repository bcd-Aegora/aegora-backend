import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { PreflightResult } from '../domain/preflight-result';
import type {
  PersistPreflightInput,
  PreflightDecisionRepository,
  StoredPreflight,
} from '../ports/preflight-decision.repository';

@Injectable()
export class InMemoryPreflightDecisionRepository implements PreflightDecisionRepository {
  private readonly byKey = new Map<string, StoredPreflight>();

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
    const result: PreflightResult = {
      requestId,
      decisionId,
      decision: input.decision,
      reasonCodes: [...input.reasonCodes],
      policyId: input.policyId,
      policyVersion: input.policyVersion,
      policyHash: input.policyHash,
      approvalId: null,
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
