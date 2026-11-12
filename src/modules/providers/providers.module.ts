import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../infrastructure/database/database.module';
import { WorkspaceAccessModule } from '../identity/workspace-access.module';
import { PrismaProviderRepository } from './infrastructure/prisma-provider.repository';
import { PROVIDER_REPOSITORY } from './ports/provider.repository';
import { ProvidersController } from './providers.controller';
import { ProvidersService } from './providers.service';

@Module({
  imports: [DatabaseModule, WorkspaceAccessModule],
  controllers: [ProvidersController],
  providers: [
    ProvidersService,
    PrismaProviderRepository,
    {
      provide: PROVIDER_REPOSITORY,
      useExisting: PrismaProviderRepository,
    },
  ],
  exports: [ProvidersService],
})
export class ProvidersModule {}
