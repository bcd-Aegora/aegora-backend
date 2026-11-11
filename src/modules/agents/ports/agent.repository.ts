import type {
  AgentRecord,
  CreateAgentInput,
  UpdateAgentInput,
} from '../domain/agent';
import type { AgentStatus } from '../domain/agent-status';

export const AGENT_REPOSITORY = Symbol('AGENT_REPOSITORY');

export type AgentRepository = {
  create(input: CreateAgentInput): Promise<AgentRecord>;
  listByWorkspace(workspaceId: string): Promise<AgentRecord[]>;
  findById(id: string): Promise<AgentRecord | null>;
  updateDetails(
    id: string,
    input: UpdateAgentInput,
  ): Promise<AgentRecord | null>;
  updateStatus(
    id: string,
    status: AgentStatus,
    timestamps: { pausedAt?: Date | null; revokedAt?: Date | null },
  ): Promise<AgentRecord | null>;
};
