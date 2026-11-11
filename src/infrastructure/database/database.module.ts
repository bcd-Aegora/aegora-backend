import { Module } from '@nestjs/common';
import { PrismaReadinessProbe } from './prisma-readiness.probe';
import { PrismaService } from './prisma.service';

@Module({
  providers: [PrismaService, PrismaReadinessProbe],
  exports: [PrismaService, PrismaReadinessProbe],
})
export class DatabaseModule {}
