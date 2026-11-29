import { ApiProperty } from '@nestjs/swagger';
import type { AgentRecord } from '../domain/agent';
import { AgentStatuses, type AgentStatus } from '../domain/agent-status';
import {
  WALLET_CUSTODY_VALUES,
  type WalletCustody,
} from '../domain/wallet-custody';

export class AgentResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  workspaceId!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ enum: Object.values(AgentStatuses) })
  status!: AgentStatus;

  /** Always present on responses; null when unset. */
  @ApiProperty({ nullable: true, type: String })
  walletLabel!: string | null;

  @ApiProperty({ nullable: true, type: String })
  walletAddress!: string | null;

  @ApiProperty({ nullable: true, type: String })
  walletProvider!: string | null;

  @ApiProperty({ nullable: true, enum: WALLET_CUSTODY_VALUES })
  walletCustody!: WalletCustody | null;

  @ApiProperty({ nullable: true, type: String })
  network!: string | null;

  @ApiProperty()
  createdAt!: string;

  @ApiProperty()
  updatedAt!: string;

  @ApiProperty({ nullable: true, type: String })
  pausedAt!: string | null;

  @ApiProperty({ nullable: true, type: String })
  revokedAt!: string | null;
}

export function toAgentResponse(agent: AgentRecord): AgentResponseDto {
  return {
    id: agent.id,
    workspaceId: agent.workspaceId,
    name: agent.name,
    status: agent.status,
    walletLabel: agent.walletLabel,
    walletAddress: agent.walletAddress,
    walletProvider: agent.walletProvider,
    walletCustody: agent.walletCustody,
    network: agent.network,
    createdAt: agent.createdAt.toISOString(),
    updatedAt: agent.updatedAt.toISOString(),
    pausedAt: agent.pausedAt?.toISOString() ?? null,
    revokedAt: agent.revokedAt?.toISOString() ?? null,
  };
}
