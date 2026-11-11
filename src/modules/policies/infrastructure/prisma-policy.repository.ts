import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import { PolicyStatuses, type PolicyRecord } from '../domain/policy';
import type { PolicyRules } from '../domain/policy-rules';
import type {
  CreatePolicyVersionInput,
  PolicyRepository,
} from '../ports/policy.repository';

@Injectable()
export class PrismaPolicyRepository implements PolicyRepository {
  constructor(private readonly prisma: PrismaService) {}

  async createVersion(input: CreatePolicyVersionInput): Promise<PolicyRecord> {
    return this.prisma.$transaction(async (tx) => {
      const latest = await tx.policy.findFirst({
        where: { agentId: input.agentId },
        orderBy: { version: 'desc' },
        select: { version: true },
      });
      const active = await tx.policy.findFirst({
        where: { agentId: input.agentId, status: PolicyStatuses.ACTIVE },
        select: { id: true },
      });

      if (active) {
        await tx.policy.update({
          where: { id: active.id },
          data: { status: PolicyStatuses.SUPERSEDED },
        });
      }

      const created = await tx.policy.create({
        data: {
          agentId: input.agentId,
          workspaceId: input.workspaceId,
          version: (latest?.version ?? 0) + 1,
          status: PolicyStatuses.ACTIVE,
          policyJson: input.rules as unknown as Prisma.InputJsonValue,
          policyHash: input.policyHash,
          supersedesPolicyId: active?.id ?? null,
          activeFrom: input.activeFrom,
          expiresAt: input.expiresAt,
          createdBySubject: input.createdBySubject,
        },
      });

      return toRecord(created);
    });
  }

  async listByAgent(agentId: string): Promise<PolicyRecord[]> {
    const rows = await this.prisma.policy.findMany({
      where: { agentId },
      orderBy: { version: 'desc' },
    });
    return rows.map(toRecord);
  }

  async findById(id: string): Promise<PolicyRecord | null> {
    const row = await this.prisma.policy.findUnique({ where: { id } });
    return row ? toRecord(row) : null;
  }

  async findActiveByAgent(agentId: string): Promise<PolicyRecord | null> {
    const row = await this.prisma.policy.findFirst({
      where: { agentId, status: PolicyStatuses.ACTIVE },
    });
    return row ? toRecord(row) : null;
  }
}

function toRecord(row: {
  id: string;
  agentId: string;
  workspaceId: string;
  version: number;
  status: 'ACTIVE' | 'SUPERSEDED';
  policyJson: Prisma.JsonValue;
  policyHash: string;
  supersedesPolicyId: string | null;
  activeFrom: Date | null;
  expiresAt: Date | null;
  createdBySubject: string;
  createdAt: Date;
}): PolicyRecord {
  return {
    id: row.id,
    agentId: row.agentId,
    workspaceId: row.workspaceId,
    version: row.version,
    status: row.status,
    rules: row.policyJson as PolicyRules,
    policyHash: row.policyHash,
    supersedesPolicyId: row.supersedesPolicyId,
    activeFrom: row.activeFrom,
    expiresAt: row.expiresAt,
    createdBySubject: row.createdBySubject,
    createdAt: row.createdAt,
  };
}
