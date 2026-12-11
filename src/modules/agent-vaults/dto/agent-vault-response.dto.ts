import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { AgentVaultView } from '../application/agent-vault.service';

export class AgentVaultIssueDto {
  @ApiProperty({ enum: ['critical', 'warning'] })
  severity!: 'critical' | 'warning';

  @ApiProperty({ example: 'VAULT_EMPTY' })
  code!: string;

  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Asset symbol, or null for the whole vault',
  })
  asset!: string | null;

  @ApiProperty()
  title!: string;

  @ApiProperty({ description: 'What to do about it' })
  action!: string;
}

export class AgentVaultAssetDto {
  @ApiProperty({ example: 'USDC' })
  symbol!: string;

  @ApiProperty()
  address!: string;

  @ApiProperty({ description: 'Base units held for this agent' })
  balanceBaseUnits!: string;

  @ApiProperty({ description: 'On-chain cap per UTC day, base units' })
  dailyLimitBaseUnits!: string;

  @ApiProperty()
  spentTodayBaseUnits!: string;

  @ApiProperty()
  remainingTodayBaseUnits!: string;

  @ApiProperty({
    description:
      'The most one payment can move on chain right now: min(balance, remaining today)',
  })
  spendableNowBaseUnits!: string;
}

export class AgentVaultPolicyDto {
  @ApiProperty()
  version!: number;

  @ApiProperty()
  dailyBudgetBaseUnits!: string;

  @ApiProperty()
  perTransactionMaxBaseUnits!: string;
}

export class AgentVaultOnChainDto {
  @ApiProperty()
  chainId!: number;

  @ApiProperty()
  vaultAddress!: string;

  @ApiProperty()
  vaultPaused!: boolean;

  @ApiProperty({ enum: ['NONE', 'ACTIVE', 'PAUSED', 'REVOKED'] })
  agentStatus!: string;

  @ApiProperty()
  revokedLocally!: boolean;
}

export class AgentVaultResponseDto {
  @ApiProperty()
  agentId!: string;

  @ApiProperty({ format: 'date-time' })
  checkedAt!: string;

  @ApiProperty({
    enum: ['ok', 'not_configured', 'unreachable'],
    description:
      'not_configured: payments do not use on-chain vaults here; unreachable: the chain could not be read',
  })
  availability!: 'ok' | 'not_configured' | 'unreachable';

  @ApiPropertyOptional({ description: 'Why the vault could not be read' })
  detail?: string;

  @ApiProperty({ type: AgentVaultOnChainDto, nullable: true })
  vault!: AgentVaultOnChainDto | null;

  @ApiProperty({
    type: AgentVaultPolicyDto,
    nullable: true,
    description: 'Active budget, or null when none',
  })
  policy!: AgentVaultPolicyDto | null;

  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Per-agent top-up ceiling when automatic funding is on',
  })
  autoFundCapBaseUnits!: string | null;

  @ApiProperty({ type: AgentVaultAssetDto, isArray: true })
  assets!: AgentVaultAssetDto[];

  @ApiProperty({
    type: AgentVaultIssueDto,
    isArray: true,
    description: 'Worst first',
  })
  issues!: AgentVaultIssueDto[];

  @ApiProperty({
    nullable: true,
    type: String,
    format: 'date-time',
    description: 'When the on-chain daily counter resets (00:00 UTC)',
  })
  dailyResetAt!: string | null;
}

export function toAgentVaultResponse(
  view: AgentVaultView,
): AgentVaultResponseDto {
  const chain = view.chain;
  return {
    agentId: view.agentId,
    checkedAt: view.checkedAt.toISOString(),
    availability:
      chain === null
        ? 'ok'
        : !chain.configured
          ? 'not_configured'
          : 'unreachable',
    ...(chain === null
      ? {}
      : { detail: !chain.configured ? chain.reason : chain.error }),
    vault: view.vault,
    policy: view.policy,
    autoFundCapBaseUnits: view.autoFundCapBaseUnits,
    assets: view.assessment?.assets ?? [],
    issues: view.assessment?.issues ?? [],
    dailyResetAt: view.assessment?.dailyResetAt.toISOString() ?? null,
  };
}
