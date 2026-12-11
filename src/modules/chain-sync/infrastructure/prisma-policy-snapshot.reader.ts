import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import type {
  PolicySnapshot,
  PolicySnapshotReader,
} from '../ports/policy-snapshot.reader';

@Injectable()
export class PrismaPolicySnapshotReader implements PolicySnapshotReader {
  constructor(private readonly prisma: PrismaService) {}

  async getById(policyId: string): Promise<PolicySnapshot | null> {
    const row = await this.prisma.policy.findUnique({
      where: { id: policyId },
    });
    return row ? toSnapshot(row) : null;
  }

  async getActiveForAgent(agentId: string): Promise<PolicySnapshot | null> {
    const row = await this.prisma.policy.findFirst({
      where: { agentId, status: 'ACTIVE' },
      orderBy: { version: 'desc' },
    });
    return row ? toSnapshot(row) : null;
  }
}

function toSnapshot(row: {
  id: string;
  agentId: string;
  workspaceId: string;
  version: number;
  policyHash: string;
  policyJson: unknown;
  expiresAt: Date | null;
}): PolicySnapshot {
  const rules =
    row.policyJson &&
    typeof row.policyJson === 'object' &&
    !Array.isArray(row.policyJson)
      ? (row.policyJson as Record<string, unknown>)
      : {};
  const perTx = rules.perTransactionMaxBaseUnits;
  const approvalThreshold = rules.approvalThresholdBaseUnits;
  return {
    id: row.id,
    agentId: row.agentId,
    workspaceId: row.workspaceId,
    version: row.version,
    policyHash: row.policyHash,
    approvalThresholdBaseUnits:
      typeof approvalThreshold === 'string' && approvalThreshold.length > 0
        ? approvalThreshold
        : '0',
    perTransactionMaxBaseUnits:
      typeof perTx === 'string' && perTx.length > 0 ? perTx : '0',
    expiresAt: row.expiresAt,
  };
}
