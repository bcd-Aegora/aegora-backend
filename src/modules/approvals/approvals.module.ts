import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../infrastructure/database/database.module';
import { WorkspaceAccessModule } from '../identity/workspace-access.module';
import { RiskModule } from '../risk/risk.module';
import { WalletsModule } from '../wallets/wallets.module';
import { ApprovalsController } from './approvals.controller';
import { ApprovalsService } from './approvals.service';
import { PrismaApprovalRepository } from './infrastructure/prisma-approval.repository';
import { PrismaApprovalSigningAdapter } from './infrastructure/prisma-approval-signing.adapter';
import { APPROVAL_REPOSITORY } from './ports/approval.repository';
import { APPROVAL_SIGNING_CONTEXT } from './ports/approval-signing.port';

@Module({
  imports: [DatabaseModule, WorkspaceAccessModule, RiskModule, WalletsModule],
  controllers: [ApprovalsController],
  providers: [
    ApprovalsService,
    PrismaApprovalRepository,
    PrismaApprovalSigningAdapter,
    {
      provide: APPROVAL_REPOSITORY,
      useExisting: PrismaApprovalRepository,
    },
    {
      provide: APPROVAL_SIGNING_CONTEXT,
      useExisting: PrismaApprovalSigningAdapter,
    },
  ],
  exports: [ApprovalsService, APPROVAL_REPOSITORY],
})
export class ApprovalsModule {}
