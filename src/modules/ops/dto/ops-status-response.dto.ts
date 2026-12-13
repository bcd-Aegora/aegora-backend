import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { OpsStatus } from '../application/ops-status.service';

export class OpsIssueDto {
  @ApiProperty({ enum: ['critical', 'warning'] })
  severity!: 'critical' | 'warning';

  @ApiProperty({ example: 'WALLET_LOW_GAS' })
  code!: string;

  @ApiProperty()
  title!: string;

  @ApiProperty({ description: 'What to do about it' })
  action!: string;
}

export class OpsDependencyDto {
  @ApiProperty({ example: 'postgres' })
  name!: string;

  @ApiProperty({ enum: ['required', 'info'] })
  kind!: string;

  @ApiProperty({ enum: ['ok', 'down', 'skipped'] })
  status!: string;

  @ApiPropertyOptional()
  detail?: string;
}

export class OpsWalletDto {
  @ApiProperty({
    enum: [
      'REGISTRAR',
      'PAYMENT_AUTHORIZER',
      'SETTLEMENT_SIGNER',
      'FUND_MANAGER',
    ],
  })
  role!: string;

  @ApiProperty({ description: 'Public address only' })
  address!: string;

  @ApiProperty({ description: 'Gas balance in wei (integer string)' })
  nativeWei!: string;

  @ApiProperty({
    nullable: true,
    type: String,
    description: 'USDC in base units; Fund Manager only',
  })
  usdcBaseUnits!: string | null;
}

export class OpsChainDto {
  @ApiProperty({ description: 'False when BLOCKCHAIN_RPC_URL is not set' })
  configured!: boolean;

  @ApiProperty()
  reachable!: boolean;

  @ApiPropertyOptional({ description: 'Why the RPC is unreachable' })
  error?: string;

  @ApiPropertyOptional()
  chainId?: number;

  @ApiPropertyOptional()
  blockNumber?: number;

  @ApiPropertyOptional()
  blockAgeSeconds?: number;

  @ApiProperty({ type: OpsWalletDto, isArray: true })
  wallets!: OpsWalletDto[];

  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Per-agent funding cap when automatic funding is on',
  })
  autoFundCapBaseUnits!: string | null;
}

export class OpsChainSyncDto {
  @ApiProperty()
  pending!: number;

  @ApiProperty()
  processing!: number;

  @ApiProperty()
  failed!: number;

  @ApiProperty({ description: 'Open jobs untouched for over 5 minutes' })
  stuck!: number;

  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  oldestOpenCreatedAt!: string | null;
}

export class OpsUncertainPaymentDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  paymentRequestId!: string;

  @ApiProperty()
  amountBaseUnits!: string;

  @ApiProperty()
  asset!: string;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;
}

export class OpsPaymentCountsDto {
  @ApiProperty() CREATED!: number;
  @ApiProperty() SUBMITTED!: number;
  @ApiProperty() SETTLED!: number;
  @ApiProperty() FAILED!: number;
  @ApiProperty() UNCERTAIN!: number;
}

export class OpsPaymentsDto {
  @ApiProperty()
  windowHours!: number;

  @ApiProperty({ type: OpsPaymentCountsDto })
  byStatus!: OpsPaymentCountsDto;

  @ApiProperty({
    type: OpsUncertainPaymentDto,
    isArray: true,
    description: 'UNCERTAIN payments of any age, newest first (at most 10)',
  })
  uncertain!: OpsUncertainPaymentDto[];

  @ApiProperty()
  stuckSubmitted!: number;
}

export class OpsWebhooksDto {
  @ApiProperty()
  failed!: number;

  @ApiProperty()
  retrying!: number;
}

export class OpsStatusResponseDto {
  @ApiProperty({ enum: ['ok', 'warning', 'critical'] })
  overall!: 'ok' | 'warning' | 'critical';

  @ApiProperty({ format: 'date-time' })
  checkedAt!: string;

  @ApiProperty({ type: OpsIssueDto, isArray: true, description: 'Worst first' })
  issues!: OpsIssueDto[];

  @ApiProperty({ type: OpsDependencyDto, isArray: true })
  dependencies!: OpsDependencyDto[];

  @ApiProperty({ type: OpsChainDto })
  chain!: OpsChainDto;

  @ApiProperty({ type: OpsChainSyncDto })
  chainSync!: OpsChainSyncDto;

  @ApiProperty({ type: OpsPaymentsDto })
  payments!: OpsPaymentsDto;

  @ApiProperty({ type: OpsWebhooksDto })
  webhooks!: OpsWebhooksDto;
}

export function toOpsStatusResponse(status: OpsStatus): OpsStatusResponseDto {
  const chain = status.chain;
  return {
    overall: status.overall,
    checkedAt: status.checkedAt.toISOString(),
    issues: status.issues,
    dependencies: status.dependencies,
    chain: !chain.configured
      ? {
          configured: false,
          reachable: false,
          wallets: [],
          autoFundCapBaseUnits: null,
        }
      : !chain.reachable
        ? {
            configured: true,
            reachable: false,
            error: chain.error,
            wallets: [],
            autoFundCapBaseUnits: null,
          }
        : {
            configured: true,
            reachable: true,
            chainId: chain.chainId,
            blockNumber: chain.blockNumber,
            blockAgeSeconds: chain.blockAgeSeconds,
            wallets: chain.wallets,
            autoFundCapBaseUnits: chain.autoFundCapBaseUnits,
          },
    chainSync: {
      ...status.chainSync,
      oldestOpenCreatedAt:
        status.chainSync.oldestOpenCreatedAt?.toISOString() ?? null,
    },
    payments: {
      windowHours: status.payments.windowHours,
      byStatus: status.payments.byStatus,
      uncertain: status.payments.uncertain.map((p) => ({
        ...p,
        createdAt: p.createdAt.toISOString(),
      })),
      stuckSubmitted: status.payments.stuckSubmitted,
    },
    webhooks: status.webhooks,
  };
}
