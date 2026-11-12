import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../infrastructure/database/database.module';
import { PrismaBudgetAdapter } from './infrastructure/prisma-budget.adapter';
import { BUDGET_PORT } from './ports/budget.port';

@Module({
  imports: [DatabaseModule],
  providers: [
    PrismaBudgetAdapter,
    { provide: BUDGET_PORT, useExisting: PrismaBudgetAdapter },
  ],
  exports: [BUDGET_PORT],
})
export class RiskModule {}
