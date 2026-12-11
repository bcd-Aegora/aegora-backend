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
  // Missing or malformed fields read as the most restrictive value.
  return {
    id: row.id,
    agentId: row.agentId,
    workspaceId: row.workspaceId,
    version: row.version,
    policyHash: row.policyHash,
    perTransactionMaxBaseUnits: amountOrZero(rules.perTransactionMaxBaseUnits),
    approvalThresholdBaseUnits: amountOrZero(rules.approvalThresholdBaseUnits),
    dailyBudgetBaseUnits: amountOrZero(rules.dailyBudgetBaseUnits),
    allowedAssets: stringList(rules.allowedAssets),
    allowedNetworks: stringList(rules.allowedNetworks),
    expiresAt: row.expiresAt,
  };
}

function amountOrZero(value: unknown): string {
  return typeof value === 'string' && /^\d+$/.test(value) ? value : '0';
}

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}
