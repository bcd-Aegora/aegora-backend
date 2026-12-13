import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../infrastructure/database/database.module';
import { AgentsModule } from '../agents/agents.module';
import { ApprovalAlertsModule } from '../approvals/approval-alerts.module';
import { WorkspaceAccessModule } from '../identity/workspace-access.module';
import { PoliciesModule } from '../policies/policies.module';
import { ProvidersModule } from '../providers/providers.module';
import { RiskModule } from '../risk/risk.module';
import { CatalogTrustAdapter } from './infrastructure/catalog-trust.adapter';
import { PrismaPreflightDecisionRepository } from './infrastructure/prisma-preflight-decision.repository';
import { PrismaRiskAdapter } from './infrastructure/prisma-risk.adapter';
import { StubTrustAdapter } from './infrastructure/stub-trust.adapter';
import { PreflightController } from './preflight.controller';
import { PreflightService } from './preflight.service';
import { PREFLIGHT_DECISION_REPOSITORY } from './ports/preflight-decision.repository';
import { RISK_PORT } from './ports/risk.port';
import { TRUST_PORT } from './ports/trust.port';

@Module({
  imports: [
    DatabaseModule,
    AgentsModule,
    PoliciesModule,
    WorkspaceAccessModule,
    ProvidersModule,
    RiskModule,
    ApprovalAlertsModule,
  ],

  controllers: [PreflightController],
  providers: [
    PreflightService,
    PrismaPreflightDecisionRepository,
    CatalogTrustAdapter,
    StubTrustAdapter,
    PrismaRiskAdapter,
    {
      provide: PREFLIGHT_DECISION_REPOSITORY,
      useExisting: PrismaPreflightDecisionRepository,
    },
    {
      provide: TRUST_PORT,
      useExisting: CatalogTrustAdapter,
    },
    {
      provide: RISK_PORT,
      useExisting: PrismaRiskAdapter,
    },
  ],
  exports: [PreflightService, TRUST_PORT],
})
export class PreflightModule {}
