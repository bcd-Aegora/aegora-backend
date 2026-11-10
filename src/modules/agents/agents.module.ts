import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../infrastructure/database/database.module';
import { WorkspaceAccessModule } from '../identity/workspace-access.module';
import { AgentsController } from './agents.controller';
import { AgentsService } from './agents.service';
import { PrismaAgentRepository } from './infrastructure/prisma-agent.repository';
import { AGENT_REPOSITORY } from './ports/agent.repository';

@Module({
  imports: [DatabaseModule, WorkspaceAccessModule],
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
