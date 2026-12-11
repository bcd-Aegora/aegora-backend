import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import type { RegistryWriteLock } from '../ports/registry-write-lock';

const LOCK_NAMESPACE = 'aegora:registry-policy-write';

@Injectable()
export class PrismaRegistryWriteLock implements RegistryWriteLock {
  constructor(private readonly prisma: PrismaService) {}

  runExclusive<T>(agentId: string, operation: () => Promise<T>): Promise<T> {
    return this.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`
          SELECT pg_advisory_xact_lock(
            hashtext(${LOCK_NAMESPACE}),
            hashtext(${agentId})
          )
        `;
        return operation();
      },
      { maxWait: 10_000, timeout: 180_000 },
    );
  }
}
