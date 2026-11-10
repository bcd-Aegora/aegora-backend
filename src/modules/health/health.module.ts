import { Module } from '@nestjs/common';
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
    {
      provide: READINESS_PROBES,
      useFactory: (
        postgres: PrismaReadinessProbe,
        redis: RedisReadinessProbe,
      ) => [postgres, redis],
      inject: [PrismaReadinessProbe, RedisReadinessProbe],
    },
  ],
})
export class HealthModule {}
