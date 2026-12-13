import { Injectable } from '@nestjs/common';
import { AppError } from '../../../app/errors/app-error';
import { ErrorCodes } from '../../../app/errors/error-codes';
import { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import { Decisions, type Decision } from '../../policies/domain/decision';
import type { ReasonCode } from '../../policies/domain/reason-codes';
import { noDecisions, type DecisionCounts } from '../domain/decision-counts';
import { parseTrustEvidence } from '../domain/parse-trust-evidence';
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
      include: { decision: true, approval: true },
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
        approvalId: row.approval?.id ?? null,
        evaluatedAt: row.decision.evaluatedAt.toISOString(),
        correlationId: row.correlationId,
        trustEvidence: parseTrustEvidence(row.decision.trustEvidence),
      },
    };
  }

  async persist(input: PersistPreflightInput): Promise<PreflightResult> {
    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const paymentRequest = await tx.paymentRequest.create({
          data: {
            ...(input.paymentRequestId?.trim()
              ? { id: input.paymentRequestId.trim() }
              : {}),
            workspaceId: input.workspaceId,
            agentId: input.agentId,
            idempotencyKey: input.idempotencyKey,
            amountBaseUnits: input.amountBaseUnits,
            asset: input.asset,
            network: input.network,
            providerId: input.providerId,
            category: input.category,
            payToSnapshot: input.payToSnapshot,
            requestFingerprint: input.requestFingerprint,
            orderId: input.orderId,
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
                trustEvidence: input.trustEvidence,
                evaluatedAt: input.evaluatedAt,
              },
            },
          },
          include: { decision: true },
        });

        if (!paymentRequest.decision) {
          throw new Error(
            'Policy decision was not persisted with payment request',
          );
        }

        let approvalId: string | null = null;
        if (
          input.decision === Decisions.REVIEW &&
          input.approvalExpiresAt !== null
        ) {
          const approval = await tx.approvalRequest.create({
            data: {
              workspaceId: input.workspaceId,
              agentId: input.agentId,
              paymentRequestId: paymentRequest.id,
              policyDecisionId: paymentRequest.decision.id,
              amountBaseUnits: input.amountBaseUnits,
              asset: input.asset,
              network: input.network,
              providerId: input.providerId,
              category: input.category,
              reasonCodes: input.reasonCodes,
              policyVersion: input.policyVersion,
              policyHash: input.policyHash,
              expiresAt: input.approvalExpiresAt,
            },
          });
          approvalId = approval.id;
        }

        return { paymentRequest, approvalId };
      });

      // After the commit, so nobody is told about a rolled-back approval.
      if (created.approvalId) input.onApprovalCreated?.(created.approvalId);

      const decision = created.paymentRequest.decision!;
      return {
        requestId: created.paymentRequest.id,
        decisionId: decision.id,
        decision: decision.decision as Decision,
        reasonCodes: decision.reasonCodes as ReasonCode[],
        policyId: decision.policyId,
        policyVersion: decision.policyVersion,
        policyHash: decision.policyHash,
        approvalId: created.approvalId,
        evaluatedAt: decision.evaluatedAt.toISOString(),
        correlationId: created.paymentRequest.correlationId,
        trustEvidence: parseTrustEvidence(decision.trustEvidence),
      };
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        return this.resolveUniqueConflict(input);
      }
      throw error;
    }
  }

  async countByDecision(
    workspaceId: string,
    from: Date,
    to: Date,
  ): Promise<DecisionCounts> {
    const groups = await this.prisma.policyDecision.groupBy({
      by: ['decision'],
      where: { workspaceId, evaluatedAt: { gte: from, lt: to } },
      _count: { _all: true },
    });
    const counts = noDecisions();
    for (const group of groups) {
      counts[group.decision as Decision] = group._count._all;
    }
    return counts;
  }

  private async resolveUniqueConflict(
    input: PersistPreflightInput,
  ): Promise<PreflightResult> {
    const existing = await this.findByIdempotencyKey(
      input.workspaceId,
      input.agentId,
      input.idempotencyKey,
    );
    if (!existing) {
      throw new AppError(
        ErrorCodes.INTERNAL_ERROR,
        'Idempotency conflict could not be resolved',
        500,
      );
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
}
