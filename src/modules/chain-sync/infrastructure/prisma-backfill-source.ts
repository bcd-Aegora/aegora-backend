import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import type { BackfillSource } from '../ports/backfill-source.port';

@Injectable()
export class PrismaBackfillSource implements BackfillSource {
  constructor(private readonly prisma: PrismaService) {}

  async agents(workspaceId?: string) {
    return this.prisma.agent.findMany({
      where: workspaceId ? { workspaceId } : {},
      select: { id: true, workspaceId: true, status: true },
      orderBy: { createdAt: 'asc' },
    });
  }

  async activePolicies(workspaceId?: string) {
    const rows = await this.prisma.policy.findMany({
      where: { status: 'ACTIVE', ...(workspaceId ? { workspaceId } : {}) },
      select: { id: true, agentId: true, workspaceId: true, version: true },
      orderBy: { version: 'desc' },
    });
    // Highest version first, so the first row per agent wins.
    const byAgent = new Map<string, (typeof rows)[number]>();
    for (const row of rows) {
      if (!byAgent.has(row.agentId)) byAgent.set(row.agentId, row);
    }
    return [...byAgent.values()].map(({ id, agentId, workspaceId: ws }) => ({
      id,
      agentId,
      workspaceId: ws,
    }));
  }

  async services(workspaceId?: string) {
    return this.prisma.paidService.findMany({
      where: workspaceId ? { workspaceId } : {},
      select: { id: true, workspaceId: true, externalKey: true, status: true },
      orderBy: { createdAt: 'asc' },
    });
  }
}
