import { Module } from '@nestjs/common';
import { RedisReadinessProbe } from './redis-readiness.probe';
import { RedisService } from './redis.service';

@Module({
  providers: [RedisService, RedisReadinessProbe],
  exports: [RedisService, RedisReadinessProbe],
})
export class RedisModule {}
