import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../infrastructure/database/database.module';
import { ChainSyncModule } from '../chain-sync/chain-sync.module';
import { WorkspaceAccessModule } from '../identity/workspace-access.module';
import { ApproversController } from './approvers.controller';
import { ApproversService } from './approvers.service';
import { PrismaWorkspaceApproverRepository } from './infrastructure/prisma-workspace-approver.repository';
import { WORKSPACE_APPROVER_REPOSITORY } from './ports/workspace-approver.repository';

@Module({
  imports: [DatabaseModule, WorkspaceAccessModule, ChainSyncModule],
  controllers: [ApproversController],
  providers: [
    ApproversService,
    PrismaWorkspaceApproverRepository,
    {
      provide: WORKSPACE_APPROVER_REPOSITORY,
      useExisting: PrismaWorkspaceApproverRepository,
    },
  ],
  exports: [ApproversService],
})
export class ApproversModule {}
