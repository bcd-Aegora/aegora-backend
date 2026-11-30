import { Injectable } from '@nestjs/common';
import type {
  AgentLifecycleStatus,
  AgentStatusReader,
} from '../ports/agent-status.reader';

@Injectable()
export class InMemoryAgentStatusReader implements AgentStatusReader {
  private readonly statuses = new Map<string, AgentLifecycleStatus>();

  set(agentId: string, status: AgentLifecycleStatus): void {
    this.statuses.set(agentId, status);
  }

  async getStatus(agentId: string): Promise<AgentLifecycleStatus | null> {
    return this.statuses.get(agentId) ?? null;
  }
}
