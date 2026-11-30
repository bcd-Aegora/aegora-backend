import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../infrastructure/database/database.module';
import { ChainSyncModule } from '../chain-sync/chain-sync.module';
import { WorkspaceAccessModule } from '../identity/workspace-access.module';
import { AgentsController } from './agents.controller';
import { AgentsService } from './agents.service';
import { PrismaAgentRepository } from './infrastructure/prisma-agent.repository';
import { AGENT_REPOSITORY } from './ports/agent.repository';

@Module({
  imports: [DatabaseModule, WorkspaceAccessModule, ChainSyncModule],
  controllers: [AgentsController],
  providers: [
    AgentsService,
    PrismaAgentRepository,
    {
      provide: AGENT_REPOSITORY,
      useExisting: PrismaAgentRepository,
    },
  ],
  exports: [AgentsService],
})
export class AgentsModule {}
