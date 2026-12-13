import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { BlockchainModule } from './infrastructure/blockchain/blockchain.module';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { validateEnv } from './app/config/validate-env';
import { QueueModule } from './infrastructure/queue/queue.module';
import { AccountModule } from './modules/account/account.module';
import { AgentsModule } from './modules/agents/agents.module';
import { ApiKeysModule } from './modules/api-keys/api-keys.module';
import { ApprovalsModule } from './modules/approvals/approvals.module';
import { ChainSyncModule } from './modules/chain-sync/chain-sync.module';
import { DevModule } from './modules/dev/dev.module';
import { HealthModule } from './modules/health/health.module';
import { OpsModule } from './modules/ops/ops.module';
import { AgentVaultsModule } from './modules/agent-vaults/agent-vaults.module';
import { IdentityModule } from './modules/identity/identity.module';
import { OidcAuthGuard } from './modules/identity/oidc-auth.guard';
import { WorkspaceAccessModule } from './modules/identity/workspace-access.module';
import { WorkspaceRateLimitGuard } from './modules/identity/workspace-rate-limit.guard';
import { workspaceRateLimitOptions } from './modules/identity/workspace-rate-limit.config';
import { MembershipsModule } from './modules/memberships/memberships.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { PoliciesModule } from './modules/policies/policies.module';
import { PreflightModule } from './modules/preflight/preflight.module';
import { ProvidersModule } from './modules/providers/providers.module';
import { AuditModule } from './modules/audit/audit.module';
import { ReceiptsModule } from './modules/receipts/receipts.module';
import { RiskModule } from './modules/risk/risk.module';
import { WalletsModule } from './modules/wallets/wallets.module';
import { WebhooksModule } from './modules/webhooks/webhooks.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: validateEnv,
    }),
    QueueModule,
    BlockchainModule,
    ChainSyncModule,
    IdentityModule,
    WorkspaceAccessModule,
    // Per workspace per minute: 600 reads and 60 writes by default, in
    // separate buckets (see WorkspaceRateLimitGuard).
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        workspaceRateLimitOptions({
          readsPerMinute: config.get<string>('RATE_LIMIT_READS_PER_MINUTE'),
          writesPerMinute: config.get<string>('RATE_LIMIT_WRITES_PER_MINUTE'),
        }),
    }),
    HealthModule,
    OpsModule,
    AgentVaultsModule,
    MembershipsModule,
    WalletsModule,
    AccountModule,
    ApiKeysModule,
    AgentsModule,
    PoliciesModule,
    PreflightModule,
    ApprovalsModule,
    ProvidersModule,
    PaymentsModule,
    ReceiptsModule,
    AuditModule,
    RiskModule,
    DevModule,
    WebhooksModule,
  ],
  providers: [
    {
      provide: APP_GUARD,
      useExisting: OidcAuthGuard,
    },
    // Listed after OidcAuthGuard so the caller is already verified.
    {
      provide: APP_GUARD,
      useClass: WorkspaceRateLimitGuard,
    },
  ],
})
export class AppModule {}
