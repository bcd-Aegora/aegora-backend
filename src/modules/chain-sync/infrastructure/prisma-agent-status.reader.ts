import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import type {
  AgentLifecycleStatus,
  AgentStatusReader,
} from '../ports/agent-status.reader';

@Injectable()
export class PrismaAgentStatusReader implements AgentStatusReader {
  constructor(private readonly prisma: PrismaService) {}

  async getStatus(agentId: string): Promise<AgentLifecycleStatus | null> {
    const row = await this.prisma.agent.findUnique({
      where: { id: agentId },
      select: { status: true },
    });
    return row?.status ?? null;
  }
}
