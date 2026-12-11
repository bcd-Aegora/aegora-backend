import { Module } from '@nestjs/common';
import { BlockchainRpcReadinessProbe } from '../../infrastructure/blockchain/blockchain-rpc-readiness.probe';
import { DatabaseModule } from '../../infrastructure/database/database.module';
import { PrismaReadinessProbe } from '../../infrastructure/database/prisma-readiness.probe';
import { RedisModule } from '../../infrastructure/redis/redis.module';
import { RedisReadinessProbe } from '../../infrastructure/redis/redis-readiness.probe';
import { HealthController } from './health.controller';
import { READINESS_PROBES } from './readiness-probe';
import { ReadinessService } from './readiness.service';

@Module({
  imports: [DatabaseModule, RedisModule],
  controllers: [HealthController],
  providers: [
    ReadinessService,
    BlockchainRpcReadinessProbe,
    {
      provide: READINESS_PROBES,
      useFactory: (
        postgres: PrismaReadinessProbe,
        redis: RedisReadinessProbe,
        rpc: BlockchainRpcReadinessProbe,
      ) => [postgres, redis, rpc],
      inject: [
        PrismaReadinessProbe,
        RedisReadinessProbe,
        BlockchainRpcReadinessProbe,
      ],
    },
  ],
  exports: [ReadinessService],
})
export class HealthModule {}
