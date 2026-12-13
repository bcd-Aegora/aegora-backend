import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../infrastructure/database/database.module';
import { ApprovalEmailModule } from '../../infrastructure/email/approval-email.module';
import { ApprovalAlertsService } from './approval-alerts.service';
import { PrismaApproverDirectory } from './infrastructure/prisma-approver-directory';
import { APPROVAL_ALERTS } from './ports/approval-alerts.port';
import { APPROVER_DIRECTORY } from './ports/approver-directory.port';

// WEBHOOK_DISPATCHER comes from the global WebhooksModule.
@Module({
  imports: [DatabaseModule, ApprovalEmailModule],
  providers: [
    ApprovalAlertsService,
    PrismaApproverDirectory,
    { provide: APPROVER_DIRECTORY, useExisting: PrismaApproverDirectory },
    { provide: APPROVAL_ALERTS, useExisting: ApprovalAlertsService },
  ],
  exports: [APPROVAL_ALERTS],
})
export class ApprovalAlertsModule {}
