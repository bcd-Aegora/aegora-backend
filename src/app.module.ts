import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { BlockchainModule } from './infrastructure/blockchain/blockchain.module';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { validateEnv } from './app/config/validate-env';
import { QueueModule } from './infrastructure/queue/queue.module';
import { AgentsModule } from './modules/agents/agents.module';
import { ApiKeysModule } from './modules/api-keys/api-keys.module';
import { WebhooksModule } from './modules/webhooks/webhooks.module';
import { ApprovalsModule } from './modules/approvals/approvals.module';
import { ChainSyncModule } from './modules/chain-sync/chain-sync.module';
import { DevModule } from './modules/dev/dev.module';
import { HealthModule } from './modules/health/health.module';
import { IdentityModule } from './modules/identity/identity.module';
import { OidcAuthGuard } from './modules/identity/oidc-auth.guard';
import { WorkspaceAccessModule } from './modules/identity/workspace-access.module';
import { WorkspaceRateLimitGuard } from './modules/identity/workspace-rate-limit.guard';
import { MembershipsModule } from './modules/memberships/memberships.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { PoliciesModule } from './modules/policies/policies.module';
import { PreflightModule } from './modules/preflight/preflight.module';
import { ApproversModule } from './modules/approvers/approvers.module';
import { ProvidersModule } from './modules/providers/providers.module';
import { AuditModule } from './modules/audit/audit.module';
import { ReceiptsModule } from './modules/receipts/receipts.module';
import { RiskModule } from './modules/risk/risk.module';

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
    ThrottlerModule.forRoot({
      // 60 requests per minute per workspace (see WorkspaceRateLimitGuard).
      throttlers: [{ ttl: 60_000, limit: 60 }],
    }),
    HealthModule,
    MembershipsModule,
    ApiKeysModule,
    WebhooksModule,
    AgentsModule,
    PoliciesModule,
    PreflightModule,
    ApprovalsModule,
    ProvidersModule,
    ApproversModule,
    PaymentsModule,
    ReceiptsModule,
    AuditModule,
    RiskModule,
    DevModule,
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
