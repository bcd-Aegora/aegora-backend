import { Inject, Injectable, Logger } from '@nestjs/common';
import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';
import type { WorkspaceAccess } from '../identity/ports/workspace-access.port';
import { WORKSPACE_ACCESS } from '../identity/ports/workspace-access.port';
import {
  WorkspacePermissions,
  type WorkspacePermission,
} from '../identity/workspace-permissions';
import {
  CHAIN_SYNC_PORT,
  type ChainSyncPort,
} from '../chain-sync/ports/chain-sync.port';
import type { AgentRecord, UpdateAgentInput } from './domain/agent';
import {
  AgentStatuses,
  canTransitionAgentStatus,
  type AgentStatus,
} from './domain/agent-status';
import type { WalletCustody } from './domain/wallet-custody';
import {
  AGENT_REPOSITORY,
  type AgentRepository,
} from './ports/agent.repository';

export type CreateAgentCommand = {
  workspaceId: string;
  userSubject: string;
  name: string;
  walletLabel?: string;
  walletAddress?: string;
  walletProvider?: string;
  walletCustody?: WalletCustody;
  network?: string;
};

export type WorkspaceScopedCommand = {
  workspaceId: string;
  userSubject: string;
  agentId: string;
};

@Injectable()
export class AgentsService {
  private readonly logger = new Logger(AgentsService.name);

  constructor(
    @Inject(AGENT_REPOSITORY) private readonly agents: AgentRepository,
    @Inject(WORKSPACE_ACCESS) private readonly workspaceAccess: WorkspaceAccess,
    @Inject(CHAIN_SYNC_PORT) private readonly chainSync: ChainSyncPort,
  ) {}

  async create(command: CreateAgentCommand): Promise<AgentRecord> {
    await this.workspaceAccess.assertCan(
      command.userSubject,
      command.workspaceId,
      WorkspacePermissions.AGENTS_WRITE,
    );

    const created = await this.agents.create({
      workspaceId: command.workspaceId,
      name: command.name,
      walletLabel: command.walletLabel,
      walletAddress: command.walletAddress,
      walletProvider: command.walletProvider,
      walletCustody: command.walletCustody,
      network: command.network,
    });

    await this.enqueueRegister(created);
    return created;
  }

  async list(workspaceId: string, userSubject: string): Promise<AgentRecord[]> {
    await this.workspaceAccess.assertCan(
      userSubject,
      workspaceId,
      WorkspacePermissions.AGENTS_READ,
    );
    return this.agents.listByWorkspace(workspaceId);
  }

  async get(command: WorkspaceScopedCommand): Promise<AgentRecord> {
    return this.requireWorkspaceAgent(
      command,
      WorkspacePermissions.AGENTS_READ,
    );
  }

  async update(
    command: WorkspaceScopedCommand & UpdateAgentInput,
  ): Promise<AgentRecord> {
    const existing = await this.requireWorkspaceAgent(
      command,
      WorkspacePermissions.AGENTS_WRITE,
    );
    if (existing.status === AgentStatuses.REVOKED) {
      throw new AppError(
        ErrorCodes.AGENT_INVALID_TRANSITION,
        'Revoked agents cannot be updated',
        409,
      );
    }

    const updated = await this.agents.updateDetails(command.agentId, {
      name: command.name,
      walletLabel: command.walletLabel,
      walletAddress: command.walletAddress,
      walletProvider: command.walletProvider,
      walletCustody: command.walletCustody,
      network: command.network,
    });
    if (!updated) {
      throw new AppError(ErrorCodes.AGENT_NOT_FOUND, 'Agent not found', 404);
    }
    return updated;
  }

  async pause(command: WorkspaceScopedCommand): Promise<AgentRecord> {
    return this.transition(command, AgentStatuses.PAUSED, {
      pausedAt: new Date(),
    });
  }

  async resume(command: WorkspaceScopedCommand): Promise<AgentRecord> {
    return this.transition(command, AgentStatuses.ACTIVE, {
      pausedAt: null,
    });
  }

  async revoke(command: WorkspaceScopedCommand): Promise<AgentRecord> {
    return this.transition(command, AgentStatuses.REVOKED, {
      revokedAt: new Date(),
    });
  }

  private async transition(
    command: WorkspaceScopedCommand,
    nextStatus: AgentStatus,
    timestamps: { pausedAt?: Date | null; revokedAt?: Date | null },
  ): Promise<AgentRecord> {
    const existing = await this.requireWorkspaceAgent(
      command,
      WorkspacePermissions.AGENTS_LIFECYCLE,
    );
    if (!canTransitionAgentStatus(existing.status, nextStatus)) {
      throw new AppError(
        ErrorCodes.AGENT_INVALID_TRANSITION,
        `Cannot transition agent from ${existing.status} to ${nextStatus}`,
        409,
      );
    }

    const updated = await this.agents.updateStatus(
      command.agentId,
      nextStatus,
      timestamps,
    );
    if (!updated) {
      throw new AppError(ErrorCodes.AGENT_NOT_FOUND, 'Agent not found', 404);
    }

    await this.enqueueStatus(updated);
    return updated;
  }

  private async enqueueRegister(agent: AgentRecord): Promise<void> {
    try {
      await this.chainSync.enqueueRegisterAgent({
        workspaceId: agent.workspaceId,
        agentId: agent.id,
      });
    } catch (error) {
      this.logger.warn(
        `Agent ${agent.id} created but Registry sync enqueue failed: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
    }
  }

  private async enqueueStatus(agent: AgentRecord): Promise<void> {
    try {
      await this.chainSync.enqueueSetAgentStatus({
        workspaceId: agent.workspaceId,
        agentId: agent.id,
        status: agent.status,
      });
    } catch (error) {
      this.logger.warn(
        `Agent ${agent.id} status ${agent.status} saved but Registry sync enqueue failed: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
    }
  }

  private async requireWorkspaceAgent(
    command: WorkspaceScopedCommand,
    permission: WorkspacePermission,
  ): Promise<AgentRecord> {
    await this.workspaceAccess.assertCan(
      command.userSubject,
      command.workspaceId,
      permission,
    );

    const agent = await this.agents.findById(command.agentId);
    if (!agent || agent.workspaceId !== command.workspaceId) {
      throw new AppError(ErrorCodes.AGENT_NOT_FOUND, 'Agent not found', 404);
    }
    return agent;
  }
}
