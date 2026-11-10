import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { AgentRecord } from '../domain/agent';
import { AgentStatuses, type AgentStatus } from '../domain/agent-status';

export class AgentResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  workspaceId!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ enum: Object.values(AgentStatuses) })
  status!: AgentStatus;

  @ApiPropertyOptional({ nullable: true })
  walletLabel!: string | null;

  @ApiPropertyOptional({ nullable: true })
  network!: string | null;

  @ApiProperty()
  createdAt!: string;

  @ApiProperty()
  updatedAt!: string;

  @ApiPropertyOptional({ nullable: true })
  pausedAt!: string | null;

  @ApiPropertyOptional({ nullable: true })
  revokedAt!: string | null;
}

export function toAgentResponse(agent: AgentRecord): AgentResponseDto {
  return {
    id: agent.id,
    workspaceId: agent.workspaceId,
    name: agent.name,
    status: agent.status,
    walletLabel: agent.walletLabel,
    network: agent.network,
    createdAt: agent.createdAt.toISOString(),
    updatedAt: agent.updatedAt.toISOString(),
    pausedAt: agent.pausedAt?.toISOString() ?? null,
    revokedAt: agent.revokedAt?.toISOString() ?? null,
  };
}
