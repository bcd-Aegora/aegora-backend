import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../infrastructure/database/database.module';
import { ChainSyncModule } from '../chain-sync/chain-sync.module';
import { WorkspaceAccessModule } from '../identity/workspace-access.module';
import { PrismaProviderRepository } from './infrastructure/prisma-provider.repository';
import { PrismaServiceMetricsAdapter } from './infrastructure/prisma-service-metrics.adapter';
import { PROVIDER_REPOSITORY } from './ports/provider.repository';
import { SERVICE_METRICS_PORT } from './ports/service-metrics.port';
import { ProvidersController } from './providers.controller';
import { ProvidersService } from './providers.service';

@Module({
  imports: [DatabaseModule, WorkspaceAccessModule, ChainSyncModule],
  controllers: [ProvidersController],
  providers: [
    ProvidersService,
    PrismaProviderRepository,
    PrismaServiceMetricsAdapter,
    {
      provide: PROVIDER_REPOSITORY,
      useExisting: PrismaProviderRepository,
    },
    {
      provide: SERVICE_METRICS_PORT,
      useExisting: PrismaServiceMetricsAdapter,
    },
  ],
  exports: [ProvidersService, SERVICE_METRICS_PORT],
})
export class ProvidersModule {}
