import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../infrastructure/database/database.module';
import { AgentsModule } from '../agents/agents.module';
import { PrismaPolicyRepository } from './infrastructure/prisma-policy.repository';
import { PoliciesController } from './policies.controller';
import { PoliciesService } from './policies.service';
import { POLICY_REPOSITORY } from './ports/policy.repository';

@Module({
  imports: [DatabaseModule, AgentsModule],
  controllers: [PoliciesController],
  providers: [
    PoliciesService,
    PrismaPolicyRepository,
    {
      provide: POLICY_REPOSITORY,
      useExisting: PrismaPolicyRepository,
    },
  ],
  exports: [PoliciesService],
})
export class PoliciesModule {}
