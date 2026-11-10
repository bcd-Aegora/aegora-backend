import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../infrastructure/database/database.module';
import { PrismaWorkspaceAccess } from './prisma-workspace-access';
import { WORKSPACE_ACCESS } from './ports/workspace-access.port';

@Module({
  imports: [DatabaseModule],
  providers: [
    PrismaWorkspaceAccess,
    {
      provide: WORKSPACE_ACCESS,
      useExisting: PrismaWorkspaceAccess,
    },
  ],
  exports: [WORKSPACE_ACCESS],
})
export class WorkspaceAccessModule {}
