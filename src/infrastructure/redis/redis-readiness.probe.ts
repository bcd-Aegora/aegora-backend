import { Injectable } from '@nestjs/common';
import { ReadinessProbe } from '../../modules/health/readiness-probe';
import { RedisService } from './redis.service';

@Injectable()
export class RedisReadinessProbe implements ReadinessProbe {
  readonly name = 'redis';

  constructor(private readonly redis: RedisService) {}

  async ping(): Promise<void> {
    await this.redis.ping();
  }
}
