import { ConfigService } from '@nestjs/config';
import { RecordingChainSyncAdapter } from '../../chain-sync/infrastructure/recording-chain-sync.adapter';
import { InMemoryWorkspaceAccess } from '../../identity/in-memory-workspace-access';
import { InMemoryProviderRepository } from '../../providers/infrastructure/in-memory-provider.repository';
import { InMemoryServiceMetricsAdapter } from '../../providers/infrastructure/in-memory-service-metrics.adapter';
import { ProvidersService } from '../../providers/providers.service';
import { CatalogPayToResolver } from './catalog-payto.resolver';

describe('CatalogPayToResolver', () => {
  const workspaceId = 'ws_1';
  let resolver: CatalogPayToResolver;
  let providers: ProvidersService;

  beforeEach(() => {
    const repo = new InMemoryProviderRepository();
    const access = new InMemoryWorkspaceAccess();
    access.seed({ workspaceId, userSubject: 'user-1', role: 'OWNER' });
    providers = new ProvidersService(
      repo,
      access,
      new InMemoryServiceMetricsAdapter(),
      new RecordingChainSyncAdapter(),
    );
    const config = {
      get: (key: string) =>
        key === 'PAYMENT_MANAGER_MODE' ? 'rpc' : undefined,
    } as unknown as ConfigService;
    resolver = new CatalogPayToResolver(config, providers);
  });

  it('resolves payTo from the provider catalog', async () => {
    const provider = await providers.createProvider({
      workspaceId,
      userSubject: 'user-1',
      name: 'Acme',
    });
    await providers.createService({
      workspaceId,
      userSubject: 'user-1',
      providerId: provider.id,
      externalKey: 'prov_demo',
      name: 'Feed',
      payTo: '0x00000000000000000000000000000000000000A1',
      network: 'eip155:84532',
    });

    await expect(resolver.resolve(workspaceId, 'prov_demo')).resolves.toBe(
      '0x00000000000000000000000000000000000000a1',
    );
  });

  it('fails closed in rpc mode when catalog misses the key', async () => {
    await expect(
      resolver.resolve(workspaceId, 'missing'),
    ).rejects.toMatchObject({
      code: 'PAYMENT_PAYTO_UNRESOLVED',
    });
  });
});
