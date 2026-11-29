import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import type {
  AgentRecord,
  CreateAgentInput,
  UpdateAgentInput,
} from '../domain/agent';
import type { AgentStatus } from '../domain/agent-status';
import type { WalletCustody } from '../domain/wallet-custody';
import type { AgentRepository } from '../ports/agent.repository';

@Injectable()
export class PrismaAgentRepository implements AgentRepository {
  constructor(private readonly prisma: PrismaService) {}

  async create(input: CreateAgentInput): Promise<AgentRecord> {
    const row = await this.prisma.agent.create({
      data: {
        workspaceId: input.workspaceId,
        name: input.name,
        walletLabel: input.walletLabel,
        walletAddress: input.walletAddress,
        walletProvider: input.walletProvider,
        walletCustody: input.walletCustody,
        network: input.network,
      },
    });
    return toRecord(row);
  }

  async listByWorkspace(workspaceId: string): Promise<AgentRecord[]> {
    const rows = await this.prisma.agent.findMany({
      where: { workspaceId },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map(toRecord);
  }

  async findById(id: string): Promise<AgentRecord | null> {
    const row = await this.prisma.agent.findUnique({ where: { id } });
    return row ? toRecord(row) : null;
  }

  async updateDetails(
    id: string,
    input: UpdateAgentInput,
  ): Promise<AgentRecord | null> {
    try {
      const row = await this.prisma.agent.update({
        where: { id },
        data: {
          name: input.name,
          walletLabel: input.walletLabel,
          walletAddress: input.walletAddress,
          walletProvider: input.walletProvider,
          walletCustody: input.walletCustody,
          network: input.network,
        },
      });
      return toRecord(row);
    } catch {
      return null;
    }
  }

  async updateStatus(
    id: string,
    status: AgentStatus,
    timestamps: { pausedAt?: Date | null; revokedAt?: Date | null },
  ): Promise<AgentRecord | null> {
    try {
      const row = await this.prisma.agent.update({
        where: { id },
        data: {
          status,
          pausedAt: timestamps.pausedAt,
          revokedAt: timestamps.revokedAt,
        },
      });
      return toRecord(row);
    } catch {
      return null;
    }
  }
}

function toRecord(row: {
  id: string;
  workspaceId: string;
  name: string;
  status: AgentStatus;
  walletLabel: string | null;
  walletAddress: string | null;
  walletProvider: string | null;
  walletCustody: WalletCustody | null;
  network: string | null;
  createdAt: Date;
  updatedAt: Date;
  pausedAt: Date | null;
  revokedAt: Date | null;
}): AgentRecord {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    name: row.name,
    status: row.status,
    walletLabel: row.walletLabel,
    walletAddress: row.walletAddress,
    walletProvider: row.walletProvider,
    walletCustody: row.walletCustody,
    network: row.network,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    pausedAt: row.pausedAt,
    revokedAt: row.revokedAt,
  };
}
