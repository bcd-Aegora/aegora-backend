import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../infrastructure/database/database.module';
import { WorkspaceAccessModule } from '../identity/workspace-access.module';
import { AuditController } from './audit.controller';
import { AuditService } from './audit.service';
import { PrismaAuditTimelineAdapter } from './infrastructure/prisma-audit-timeline.adapter';
import { AUDIT_TIMELINE_PORT } from './ports/audit-timeline.port';

@Module({
  imports: [DatabaseModule, WorkspaceAccessModule],
  controllers: [AuditController],
  providers: [
    AuditService,
    PrismaAuditTimelineAdapter,
    { provide: AUDIT_TIMELINE_PORT, useExisting: PrismaAuditTimelineAdapter },
  ],
  exports: [AuditService],
})
export class AuditModule {}
