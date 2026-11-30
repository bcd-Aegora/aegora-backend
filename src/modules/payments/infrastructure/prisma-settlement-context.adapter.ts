import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import type { Decision } from '../../policies/domain/decision';
import type {
  SettlementContext,
  SettlementContextPort,
} from '../ports/settlement-context.port';

@Injectable()
export class PrismaSettlementContextAdapter implements SettlementContextPort {
  constructor(private readonly prisma: PrismaService) {}

  async findByPaymentRequestId(
    paymentRequestId: string,
  ): Promise<SettlementContext | null> {
    const row = await this.prisma.paymentRequest.findUnique({
      where: { id: paymentRequestId },
      include: { decision: true, approval: true },
    });
    if (!row?.decision) {
      return null;
    }

    return {
      paymentRequestId: row.id,
      workspaceId: row.workspaceId,
      agentId: row.agentId,
      amountBaseUnits: row.amountBaseUnits,
      asset: row.asset,
      network: row.network,
      providerId: row.providerId,
      category: row.category,
      payToSnapshot: row.payToSnapshot,
      evaluatedAt: row.decision.evaluatedAt,
      requestFingerprint: row.requestFingerprint,
      decision: row.decision.decision as Decision,
      reasonCodes: [...row.decision.reasonCodes],
      policyVersion: row.decision.policyVersion,
      policyHash: row.decision.policyHash,
      approvalId: row.approval?.id ?? null,
      correlationId: row.correlationId,
    };
  }
}
