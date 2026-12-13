import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { PrismaX402AttemptRepository } from '../../src/modules/payments/infrastructure/prisma-x402-attempt.repository';
import { testDatabaseUrl } from './test-database';

describe('PrismaX402AttemptRepository (database)', () => {
  const ids: string[] = [];
  let prisma: PrismaService;
  let repo: PrismaX402AttemptRepository;

  const newId = () => {
    const id = `prq_db_${randomUUID()}`;
    ids.push(id);
    return id;
  };
  const claim = (paymentRequestId: string, nonce: string) =>
    repo.claim({
      paymentRequestId,
      payerAddress: '0xa',
      nonce,
      validBefore: new Date(),
    });

  beforeAll(async () => {
    const url = testDatabaseUrl();
    prisma = new PrismaService({
      get: () => url,
    } as unknown as ConfigService);
    repo = new PrismaX402AttemptRepository(prisma);
    // Open the pool up front, so the parallel calls really run in parallel.
    await Promise.all(
      Array.from(
        { length: 8 },
        () => prisma.$queryRaw`SELECT pg_sleep(0.05)::text`,
      ),
    );
  });

  afterAll(async () => {
    await prisma.x402Attempt.deleteMany({
      where: { paymentRequestId: { in: ids } },
    });
    await prisma.$disconnect();
  });

  it('lets exactly one of many concurrent callers claim or close', async () => {
    for (let round = 0; round < 5; round += 1) {
      const id = newId();
      const results = await Promise.all([
        claim(id, '0x1'),
        claim(id, '0x2'),
        repo.close(id),
        claim(id, '0x3'),
        repo.close(id),
      ]);
      expect(results.filter(Boolean)).toHaveLength(1);
    }
  });

  it('stores a delivery on the claimed row', async () => {
    const id = newId();
    await claim(id, '0x1');
    await repo.saveDelivery(id, {
      httpStatus: 200,
      contentType: 'text/plain',
      responseBody: 'ok',
      responseHash: 'h',
      deliveryError: null,
      settlementTx: null,
    });
    await expect(repo.find(id)).resolves.toMatchObject({
      nonce: '0x1',
      httpStatus: 200,
      responseBody: 'ok',
    });
  });
});
