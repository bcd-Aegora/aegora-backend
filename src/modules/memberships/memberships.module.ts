import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DatabaseModule } from '../../infrastructure/database/database.module';
import { EmailModule } from '../../infrastructure/email/email.module';
import { ChainSyncModule } from '../chain-sync/chain-sync.module';
import { WorkspaceAccessModule } from '../identity/workspace-access.module';
import { MembershipsController } from './memberships.controller';
import { MembershipsService } from './memberships.service';
import {
  parseWorkspaceLimit,
  WORKSPACE_LIMIT_PER_OWNER,
} from './workspace-limit';

@Module({
  imports: [
    DatabaseModule,
    WorkspaceAccessModule,
    EmailModule,
    ChainSyncModule,
  ],
  controllers: [MembershipsController],
  providers: [
    MembershipsService,
    {
      provide: WORKSPACE_LIMIT_PER_OWNER,
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        parseWorkspaceLimit(config.get<string>('WORKSPACE_LIMIT_PER_OWNER')),
    },
  ],
  exports: [MembershipsService],
})
export class MembershipsModule {}
