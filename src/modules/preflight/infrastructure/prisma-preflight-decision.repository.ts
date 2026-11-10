import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import type { Decision } from '../../policies/domain/decision';
import type { ReasonCode } from '../../policies/domain/reason-codes';
import type { PreflightResult } from '../domain/preflight-result';
import type {
  PersistPreflightInput,
  PreflightDecisionRepository,
  StoredPreflight,
} from '../ports/preflight-decision.repository';

@Injectable()
export class PrismaPreflightDecisionRepository implements PreflightDecisionRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findByIdempotencyKey(
    workspaceId: string,
    agentId: string,
    idempotencyKey: string,
  ): Promise<StoredPreflight | null> {
    const row = await this.prisma.paymentRequest.findUnique({
      where: {
        workspaceId_agentId_idempotencyKey: {
          workspaceId,
          agentId,
          idempotencyKey,
        },
      },
      include: { decision: true },
    });
    if (!row?.decision) {
      return null;
    }

    return {
      requestId: row.id,
      workspaceId: row.workspaceId,
      agentId: row.agentId,
      idempotencyKey: row.idempotencyKey,
      requestFingerprint: row.requestFingerprint,
      result: {
        requestId: row.id,
        decisionId: row.decision.id,
        decision: row.decision.decision,
        reasonCodes: row.decision.reasonCodes as ReasonCode[],
        policyId: row.decision.policyId,
        policyVersion: row.decision.policyVersion,
        policyHash: row.decision.policyHash,
        approvalId: null,
        evaluatedAt: row.decision.evaluatedAt.toISOString(),
        correlationId: row.correlationId,
      },
    };
  }

  async persist(input: PersistPreflightInput): Promise<PreflightResult> {
    const created = await this.prisma.paymentRequest.create({
      data: {
        workspaceId: input.workspaceId,
        agentId: input.agentId,
        idempotencyKey: input.idempotencyKey,
        amountBaseUnits: input.amountBaseUnits,
        asset: input.asset,
        network: input.network,
        providerId: input.providerId,
        category: input.category,
        requestFingerprint: input.requestFingerprint,
        createdBySubject: input.createdBySubject,
        correlationId: input.correlationId,
        decision: {
          create: {
            workspaceId: input.workspaceId,
            agentId: input.agentId,
            policyId: input.policyId,
            policyVersion: input.policyVersion,
            policyHash: input.policyHash,
            decision: input.decision,
            reasonCodes: input.reasonCodes,
            evaluatedAt: input.evaluatedAt,
          },
        },
      },
      include: { decision: true },
    });

    if (!created.decision) {
      throw new Error('Policy decision was not persisted with payment request');
    }

    return {
      requestId: created.id,
      decisionId: created.decision.id,
      decision: created.decision.decision as Decision,
      reasonCodes: created.decision.reasonCodes as ReasonCode[],
      policyId: created.decision.policyId,
      policyVersion: created.decision.policyVersion,
      policyHash: created.decision.policyHash,
      approvalId: null,
      evaluatedAt: created.decision.evaluatedAt.toISOString(),
      correlationId: created.correlationId,
    };
  }
}
