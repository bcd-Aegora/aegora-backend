import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';
import { InMemoryWorkspaceAccess } from '../identity/in-memory-workspace-access';
import { ProviderStatuses, ServiceStatuses } from './domain/provider-status';
import { InMemoryProviderRepository } from './infrastructure/in-memory-provider.repository';
import { InMemoryServiceMetricsAdapter } from './infrastructure/in-memory-service-metrics.adapter';
import { ProvidersService } from './providers.service';

describe('ProvidersService', () => {
  const workspaceId = 'ws_1';
  const userSubject = 'user-1';
  let repo: InMemoryProviderRepository;
  let workspaceAccess: InMemoryWorkspaceAccess;
  let metrics: InMemoryServiceMetricsAdapter;
  let service: ProvidersService;

  beforeEach(() => {
    repo = new InMemoryProviderRepository();
    workspaceAccess = new InMemoryWorkspaceAccess();
    workspaceAccess.seed({ workspaceId, userSubject, role: 'OWNER' });
    metrics = new InMemoryServiceMetricsAdapter();
    service = new ProvidersService(repo, workspaceAccess, metrics);
  });

  it('creates a provider and paid service with payTo', async () => {
    const provider = await service.createProvider({
      workspaceId,
      userSubject,
      name: 'Acme',
      verified: true,
    });
    expect(provider.status).toBe(ProviderStatuses.ACTIVE);

    const paid = await service.createService({
      workspaceId,
      userSubject,
      providerId: provider.id,
      externalKey: 'prov_demo',
      name: 'Research feed',
      payTo: '0x00000000000000000000000000000000000000A1',
      network: 'eip155:84532',
      category: 'data',
    });
    expect(paid.payTo).toBe('0x00000000000000000000000000000000000000a1');
    expect(paid.status).toBe(ServiceStatuses.ACTIVE);
  });

  it('resolves active payTo by externalKey', async () => {
    const provider = await service.createProvider({
      workspaceId,
      userSubject,
      name: 'Acme',
    });
    await service.createService({
      workspaceId,
      userSubject,
      providerId: provider.id,
      externalKey: 'prov_demo',
      name: 'Feed',
      payTo: '0x00000000000000000000000000000000000000b2',
      network: 'eip155:84532',
    });

    await expect(
      service.resolveActivePayTo(workspaceId, 'prov_demo'),
    ).resolves.toBe('0x00000000000000000000000000000000000000b2');
  });

  it('does not resolve payTo when provider is revoked', async () => {
    const provider = await service.createProvider({
      workspaceId,
      userSubject,
      name: 'Acme',
    });
    await service.createService({
      workspaceId,
      userSubject,
      providerId: provider.id,
      externalKey: 'prov_demo',
      name: 'Feed',
      payTo: '0x00000000000000000000000000000000000000b2',
      network: 'eip155:84532',
    });
    await repo.setProviderStatus(
      workspaceId,
      provider.id,
      ProviderStatuses.REVOKED,
    );

    await expect(
      service.resolveActivePayTo(workspaceId, 'prov_demo'),
    ).resolves.toBeNull();
  });

  it('rejects duplicate externalKey', async () => {
    const provider = await service.createProvider({
      workspaceId,
      userSubject,
      name: 'Acme',
    });
    await service.createService({
      workspaceId,
      userSubject,
      providerId: provider.id,
      externalKey: 'prov_demo',
      name: 'Feed',
      payTo: '0x00000000000000000000000000000000000000b2',
      network: 'eip155:84532',
    });

    await expect(
      service.createService({
        workspaceId,
        userSubject,
        providerId: provider.id,
        externalKey: 'prov_demo',
        name: 'Other',
        payTo: '0x00000000000000000000000000000000000000c3',
        network: 'eip155:84532',
      }),
    ).rejects.toMatchObject({
      code: ErrorCodes.SERVICE_KEY_CONFLICT,
    } satisfies Partial<AppError>);
  });

  it('denies REVIEWER write', async () => {
    workspaceAccess.seed({
      workspaceId,
      userSubject: 'reviewer-1',
      role: 'REVIEWER',
    });
    await expect(
      service.createProvider({
        workspaceId,
        userSubject: 'reviewer-1',
        name: 'Nope',
      }),
    ).rejects.toMatchObject({
      code: ErrorCodes.WORKSPACE_ROLE_DENIED,
    } satisfies Partial<AppError>);
  });

  it('pauses and resumes a service', async () => {
    const provider = await service.createProvider({
      workspaceId,
      userSubject,
      name: 'Acme',
    });
    const paid = await service.createService({
      workspaceId,
      userSubject,
      providerId: provider.id,
      externalKey: 'prov_demo',
      name: 'Feed',
      payTo: '0x00000000000000000000000000000000000000b2',
      network: 'eip155:84532',
    });

    const paused = await service.pauseService({
      workspaceId,
      userSubject,
      serviceId: paid.id,
    });
    expect(paused.status).toBe(ServiceStatuses.PAUSED);
    expect(
      await service.resolveActivePayTo(workspaceId, 'prov_demo'),
    ).toBeNull();

    const resumed = await service.resumeService({
      workspaceId,
      userSubject,
      serviceId: paid.id,
    });
    expect(resumed.status).toBe(ServiceStatuses.ACTIVE);
  });
});
