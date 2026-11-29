import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type {
  AgentRecord,
  CreateAgentInput,
  UpdateAgentInput,
} from '../domain/agent';
import { AgentStatuses, type AgentStatus } from '../domain/agent-status';
import type { AgentRepository } from '../ports/agent.repository';

@Injectable()
export class InMemoryAgentRepository implements AgentRepository {
  private readonly agents = new Map<string, AgentRecord>();

  clear(): void {
    this.agents.clear();
  }

  async create(input: CreateAgentInput): Promise<AgentRecord> {
    const now = new Date();
    const agent: AgentRecord = {
      id: randomUUID(),
      workspaceId: input.workspaceId,
      name: input.name,
      status: AgentStatuses.ACTIVE,
      walletLabel: input.walletLabel ?? null,
      walletAddress: input.walletAddress ?? null,
      walletProvider: input.walletProvider ?? null,
      walletCustody: input.walletCustody ?? null,
      network: input.network ?? null,
      createdAt: now,
      updatedAt: now,
      pausedAt: null,
      revokedAt: null,
    };
    this.agents.set(agent.id, agent);
    return clone(agent);
  }

  async listByWorkspace(workspaceId: string): Promise<AgentRecord[]> {
    return [...this.agents.values()]
      .filter((agent) => agent.workspaceId === workspaceId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map(clone);
  }

  async findById(id: string): Promise<AgentRecord | null> {
    const agent = this.agents.get(id);
    return agent ? clone(agent) : null;
  }

  async updateDetails(
    id: string,
    input: UpdateAgentInput,
  ): Promise<AgentRecord | null> {
    const agent = this.agents.get(id);
    if (!agent) {
      return null;
    }

    if (input.name !== undefined) {
      agent.name = input.name;
    }
    if (input.walletLabel !== undefined) {
      agent.walletLabel = input.walletLabel;
    }
    if (input.walletAddress !== undefined) {
      agent.walletAddress = input.walletAddress;
    }
    if (input.walletProvider !== undefined) {
      agent.walletProvider = input.walletProvider;
    }
    if (input.walletCustody !== undefined) {
      agent.walletCustody = input.walletCustody;
    }
    if (input.network !== undefined) {
      agent.network = input.network;
    }
    agent.updatedAt = new Date();
    return clone(agent);
  }

  async updateStatus(
    id: string,
    status: AgentStatus,
    timestamps: { pausedAt?: Date | null; revokedAt?: Date | null },
  ): Promise<AgentRecord | null> {
    const agent = this.agents.get(id);
    if (!agent) {
      return null;
    }

    agent.status = status;
    if (timestamps.pausedAt !== undefined) {
      agent.pausedAt = timestamps.pausedAt;
    }
    if (timestamps.revokedAt !== undefined) {
      agent.revokedAt = timestamps.revokedAt;
    }
    agent.updatedAt = new Date();
    return clone(agent);
  }
}

function clone(agent: AgentRecord): AgentRecord {
  return { ...agent };
}
