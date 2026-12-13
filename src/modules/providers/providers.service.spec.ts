import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';
import { RecordingChainSyncAdapter } from '../chain-sync/infrastructure/recording-chain-sync.adapter';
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
  let chainSync: RecordingChainSyncAdapter;
  let service: ProvidersService;

  beforeEach(() => {
    repo = new InMemoryProviderRepository();
    workspaceAccess = new InMemoryWorkspaceAccess();
    workspaceAccess.seed({ workspaceId, userSubject, role: 'OWNER' });
    metrics = new InMemoryServiceMetricsAdapter();
    chainSync = new RecordingChainSyncAdapter();
    service = new ProvidersService(repo, workspaceAccess, metrics, chainSync);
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
    expect(chainSync.registerProviderCalls).toEqual([
      {
        workspaceId,
        providerKey: 'prov_demo',
        serviceId: paid.id,
      },
    ]);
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

  describe('service audit trail', () => {
    async function registerService(actor = userSubject) {
      const provider = await service.createProvider({
        workspaceId,
        userSubject: actor,
        name: 'Acme',
      });
      return service.createService({
        workspaceId,
        userSubject: actor,
        providerId: provider.id,
        externalKey: 'prov_demo',
        name: 'Feed',
        payTo: '0x00000000000000000000000000000000000000b2',
        network: 'eip155:84532',
        category: 'data',
      });
    }

    const history = (serviceId: string) =>
      service.getServiceHistory({ workspaceId, userSubject, serviceId });

    it('records REGISTERED with the actor and the initial values', async () => {
      const paid = await registerService();
      const events = await history(paid.id);
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        action: 'REGISTERED',
        actorSubject: userSubject,
        serviceId: paid.id,
        changes: { name: 'Feed', category: 'data' },
      });
    });

    it('records UPDATED with only the changed fields', async () => {
      const paid = await registerService();
      await service.updateService({
        workspaceId,
        userSubject,
        serviceId: paid.id,
        name: 'Research feed',
        category: 'data',
      });
      const [latest] = await history(paid.id);
      expect(latest).toMatchObject({
        action: 'UPDATED',
        changes: { name: { from: 'Feed', to: 'Research feed' } },
      });
      expect(latest.changes).not.toHaveProperty('category');
    });

    it('writes no event for an edit that changes nothing', async () => {
      const paid = await registerService();
      const result = await service.updateService({
        workspaceId,
        userSubject,
        serviceId: paid.id,
        name: 'Feed',
        category: 'data',
      });
      expect(result.name).toBe('Feed');
      expect(await history(paid.id)).toHaveLength(1);
    });

    it('records PAUSED then RESUMED and ignores a repeated pause', async () => {
      const paid = await registerService();
      await service.pauseService({
        workspaceId,
        userSubject,
        serviceId: paid.id,
      });
      await service.pauseService({
        workspaceId,
        userSubject,
        serviceId: paid.id,
      });
      await service.resumeService({
        workspaceId,
        userSubject,
        serviceId: paid.id,
      });
      await service.resumeService({
        workspaceId,
        userSubject,
        serviceId: paid.id,
      });
      const events = await history(paid.id);
      expect(events.map((e) => e.action)).toEqual([
        'RESUMED',
        'PAUSED',
        'REGISTERED',
      ]);
      expect(events[0].changes).toBeNull();
    });

    it('lists the newest event first', async () => {
      const paid = await registerService();
      await service.updateService({
        workspaceId,
        userSubject,
        serviceId: paid.id,
        category: 'research',
      });
      const events = await history(paid.id);
      expect(events.map((e) => e.action)).toEqual(['UPDATED', 'REGISTERED']);
    });

    it('returns SERVICE_NOT_FOUND for a service in another workspace', async () => {
      const paid = await registerService();
      workspaceAccess.seed({
        workspaceId: 'ws_other',
        userSubject,
        role: 'OWNER',
      });
      await expect(
        service.getServiceHistory({
          workspaceId: 'ws_other',
          userSubject,
          serviceId: paid.id,
        }),
      ).rejects.toMatchObject({ code: ErrorCodes.SERVICE_NOT_FOUND });
    });

    it('does not touch the stored service on a no-op pause', async () => {
      const paid = await registerService();
      const first = await service.pauseService({
        workspaceId,
        userSubject,
        serviceId: paid.id,
      });
      const before = first.updatedAt.getTime();
      await new Promise((resolve) => setTimeout(resolve, 5));
      const second = await service.pauseService({
        workspaceId,
        userSubject,
        serviceId: paid.id,
      });
      expect(second.updatedAt.getTime()).toBe(before);
      const paused = (await history(paid.id)).filter(
        (e) => e.action === 'PAUSED',
      );
      expect(paused).toHaveLength(1);
    });
  });

  describe('URL services', () => {
    const urlService = {
      name: 'FX',
      payTo: '0x00000000000000000000000000000000000000a1',
      network: 'eip155:84532',
      endpointUrl: 'https://service.example/rates',
      maxPriceBaseUnits: '5000',
    };
    const developer = 'user-dev';

    async function provider() {
      workspaceAccess.seed({
        workspaceId,
        userSubject: developer,
        role: 'DEVELOPER',
      });
      return service.createProvider({
        workspaceId,
        userSubject,
        name: 'Acme',
        verified: true,
      });
    }

    it('lets an owner create one', async () => {
      const p = await provider();
      const paid = await service.createService({
        ...urlService,
        workspaceId,
        userSubject,
        providerId: p.id,
        externalKey: 'fx',
      });
      expect(paid.endpointUrl).toBe(urlService.endpointUrl);
      expect(paid.maxPriceBaseUnits).toBe('5000');
      expect(
        (await service.findUrlService(workspaceId, 'fx'))?.providerActive,
      ).toBe(true);
    });

    it('refuses a developer for create and resume, but allows pause', async () => {
      const p = await provider();
      await expect(
        service.createService({
          ...urlService,
          workspaceId,
          userSubject: developer,
          providerId: p.id,
          externalKey: 'fx',
        }),
      ).rejects.toMatchObject({ code: ErrorCodes.WORKSPACE_ROLE_DENIED });
      expect(await service.listServices(workspaceId, userSubject)).toHaveLength(
        0,
      );

      const paid = await service.createService({
        ...urlService,
        workspaceId,
        userSubject,
        providerId: p.id,
        externalKey: 'fx',
      });
      await service.pauseService({
        workspaceId,
        userSubject: developer,
        serviceId: paid.id,
      });
      await expect(
        service.resumeService({
          workspaceId,
          userSubject: developer,
          serviceId: paid.id,
        }),
      ).rejects.toMatchObject({ code: ErrorCodes.WORKSPACE_ROLE_DENIED });
    });

    it.each([
      [{ maxPriceBaseUnits: undefined }],
      [{ endpointUrl: undefined }],
      [{ network: 'eip155:8453' }],
      [{ endpointUrl: 'ftp://service.example/x' }],
      [{ endpointUrl: 'https://10.0.0.1/x' }],
      [{ maxPriceBaseUnits: '0' }],
    ])('rejects %j', async (patch) => {
      const p = await provider();
      await expect(
        service.createService({
          ...urlService,
          ...patch,
          workspaceId,
          userSubject,
          providerId: p.id,
          externalKey: 'fx',
        }),
      ).rejects.toMatchObject({ code: ErrorCodes.VALIDATION_ERROR });
    });
  });
});
