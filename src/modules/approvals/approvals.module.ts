import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../infrastructure/database/database.module';
import { WorkspaceAccessModule } from '../identity/workspace-access.module';
import { RiskModule } from '../risk/risk.module';
import { ApprovalsController } from './approvals.controller';
import { ApprovalsService } from './approvals.service';
import { PrismaApprovalRepository } from './infrastructure/prisma-approval.repository';
import { APPROVAL_REPOSITORY } from './ports/approval.repository';

@Module({
  imports: [DatabaseModule, WorkspaceAccessModule, RiskModule],
  controllers: [ApprovalsController],
  providers: [
    ApprovalsService,
    PrismaApprovalRepository,
    {
      provide: APPROVAL_REPOSITORY,
      useExisting: PrismaApprovalRepository,
    },
  ],
  exports: [ApprovalsService, APPROVAL_REPOSITORY],
})
export class ApprovalsModule {}
