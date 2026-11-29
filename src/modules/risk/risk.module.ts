import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../infrastructure/database/database.module';
import { WorkspaceAccessModule } from '../identity/workspace-access.module';
import { PrismaBudgetAdapter } from './infrastructure/prisma-budget.adapter';
import { PrismaIncidentAdapter } from './infrastructure/prisma-incident.adapter';
import { BUDGET_PORT } from './ports/budget.port';
import { INCIDENT_PORT } from './ports/incident.port';
import { RiskController } from './risk.controller';
import { RiskService } from './risk.service';

@Module({
  imports: [DatabaseModule, WorkspaceAccessModule],
  controllers: [RiskController],
  providers: [
    RiskService,
    PrismaBudgetAdapter,
    PrismaIncidentAdapter,
    { provide: BUDGET_PORT, useExisting: PrismaBudgetAdapter },
    { provide: INCIDENT_PORT, useExisting: PrismaIncidentAdapter },
  ],
  exports: [BUDGET_PORT, INCIDENT_PORT, RiskService],
})
export class RiskModule {}
