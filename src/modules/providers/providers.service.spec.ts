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

  describe('updateService', () => {
    async function seedService() {
      const provider = await service.createProvider({
        workspaceId,
        userSubject,
        name: 'Acme',
      });
      return service.createService({
        workspaceId,
        userSubject,
        providerId: provider.id,
        externalKey: 'prov_demo',
        name: 'Feed',
        payTo: '0x00000000000000000000000000000000000000b2',
        network: 'eip155:84532',
        category: 'data',
      });
    }

    it('renames a service without touching locked fields or status', async () => {
      const paid = await seedService();
      await service.pauseService({
        workspaceId,
        userSubject,
        serviceId: paid.id,
      });

      const updated = await service.updateService({
        workspaceId,
        userSubject,
        serviceId: paid.id,
        name: 'Research feed',
        category: 'research',
      });

      expect(updated.name).toBe('Research feed');
      expect(updated.category).toBe('research');
      expect(updated.payTo).toBe(paid.payTo);
      expect(updated.network).toBe(paid.network);
      expect(updated.externalKey).toBe(paid.externalKey);
      expect(updated.status).toBe(ServiceStatuses.PAUSED);
      expect(
        await service.resolveActivePayTo(workspaceId, 'prov_demo'),
      ).toBeNull();
    });

    it('clears the category when null is sent and leaves the name alone', async () => {
      const paid = await seedService();
      const updated = await service.updateService({
        workspaceId,
        userSubject,
        serviceId: paid.id,
        category: null,
      });
      expect(updated.category).toBeNull();
      expect(updated.name).toBe('Feed');
    });

    it('rejects an update that changes nothing', async () => {
      const paid = await seedService();
      await expect(
        service.updateService({ workspaceId, userSubject, serviceId: paid.id }),
      ).rejects.toMatchObject({
        code: ErrorCodes.VALIDATION_ERROR,
      } satisfies Partial<AppError>);
    });

    it('denies REVIEWER', async () => {
      const paid = await seedService();
      workspaceAccess.seed({
        workspaceId,
        userSubject: 'reviewer-1',
        role: 'REVIEWER',
      });
      await expect(
        service.updateService({
          workspaceId,
          userSubject: 'reviewer-1',
          serviceId: paid.id,
          name: 'Nope',
        }),
      ).rejects.toMatchObject({
        code: ErrorCodes.WORKSPACE_ROLE_DENIED,
      } satisfies Partial<AppError>);
    });

    it('does not find a service from another workspace', async () => {
      const paid = await seedService();
      workspaceAccess.seed({
        workspaceId: 'ws_2',
        userSubject,
        role: 'OWNER',
      });
      await expect(
        service.updateService({
          workspaceId: 'ws_2',
          userSubject,
          serviceId: paid.id,
          name: 'Stolen',
        }),
      ).rejects.toMatchObject({
        code: ErrorCodes.SERVICE_NOT_FOUND,
      } satisfies Partial<AppError>);
    });
  });
});
