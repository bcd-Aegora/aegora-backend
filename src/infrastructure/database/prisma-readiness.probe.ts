import { Injectable } from '@nestjs/common';
import { ReadinessProbe } from '../../modules/health/readiness-probe';
import { PrismaService } from './prisma.service';

@Injectable()
export class PrismaReadinessProbe implements ReadinessProbe {
  readonly name = 'postgres';

  constructor(private readonly prisma: PrismaService) {}

  async ping(): Promise<void> {
    await this.prisma.$queryRaw`SELECT 1`;
  }
}
