import { ServiceUnavailableException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  READINESS_PROBES,
  ReadinessSkippedError,
  type ReadinessProbe,
} from './readiness-probe';
import { ReadinessService } from './readiness.service';

describe('ReadinessService', () => {
  it('reports every probe when they all respond', async () => {
    const service = await createService([
      probe('postgres'),
      probe('redis'),
      infoProbe('blockchain_rpc'),
    ]);

    await expect(service.check()).resolves.toEqual({
      status: 'ok',
      checks: [
        { name: 'postgres', kind: 'required', status: 'ok' },
        { name: 'redis', kind: 'required', status: 'ok' },
        { name: 'blockchain_rpc', kind: 'info', status: 'ok' },
      ],
    });
  });

  it('stays ready when an info probe is skipped (RPC unset)', async () => {
    const service = await createService([
      probe('postgres'),
      probe('redis'),
      {
        name: 'blockchain_rpc',
        kind: 'info',
        ping: () =>
          Promise.reject(
            new ReadinessSkippedError('BLOCKCHAIN_RPC_URL not set'),
          ),
      },
    ]);

    await expect(service.check()).resolves.toEqual({
      status: 'ok',
      checks: [
        { name: 'postgres', kind: 'required', status: 'ok' },
        { name: 'redis', kind: 'required', status: 'ok' },
        {
          name: 'blockchain_rpc',
          kind: 'info',
          status: 'skipped',
          detail: 'BLOCKCHAIN_RPC_URL not set',
        },
      ],
    });
  });

  it('stays ready when an info probe is down', async () => {
    const service = await createService([
      probe('postgres'),
      {
        name: 'blockchain_rpc',
        kind: 'info',
        ping: () => Promise.reject(new Error('connect ECONNREFUSED')),
      },
    ]);

    const result = await service.check();
    expect(result.status).toBe('ok');
    expect(result.checks).toContainEqual({
      name: 'blockchain_rpc',
      kind: 'info',
      status: 'down',
      detail: 'connect ECONNREFUSED',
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
    kind: 'required',
    ping: () => (error ? Promise.reject(error) : Promise.resolve()),
  };
}

function infoProbe(name: string): ReadinessProbe {
  return {
    name,
    kind: 'info',
    ping: () => Promise.resolve(),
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
