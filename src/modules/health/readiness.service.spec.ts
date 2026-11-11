import { ServiceUnavailableException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { READINESS_PROBES, ReadinessProbe } from './readiness-probe';
import { ReadinessService } from './readiness.service';

describe('ReadinessService', () => {
  it('reports every probe when they all respond', async () => {
    const service = await createService([probe('postgres'), probe('redis')]);

    await expect(service.check()).resolves.toEqual({
      status: 'ok',
      checks: [
        { name: 'postgres', status: 'ok' },
        { name: 'redis', status: 'ok' },
      ],
    });
  });

  it('fails closed without including the driver error', async () => {
    const service = await createService([
      probe('postgres', new Error('password=super-secret host=10.0.0.5')),
      probe('redis'),
    ]);

    try {
      await service.check();
      throw new Error('readiness should have failed');
    } catch (error) {
      expect(error).toBeInstanceOf(ServiceUnavailableException);
      const body = JSON.stringify(
        (error as ServiceUnavailableException).getResponse(),
      );
      expect(body).toContain('"status":"down"');
      expect(body).not.toContain('super-secret');
      expect(body).not.toContain('10.0.0.5');
    }
  });
});

function probe(name: string, error?: Error): ReadinessProbe {
  return {
    name,
    ping: () => (error ? Promise.reject(error) : Promise.resolve()),
  };
}

async function createService(
  probes: ReadinessProbe[],
): Promise<ReadinessService> {
  const moduleRef = await Test.createTestingModule({
    providers: [
      ReadinessService,
      { provide: READINESS_PROBES, useValue: probes },
    ],
  }).compile();

  return moduleRef.get(ReadinessService);
}
