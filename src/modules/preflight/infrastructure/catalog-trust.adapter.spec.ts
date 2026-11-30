import { RecordingChainSyncAdapter } from '../../chain-sync/infrastructure/recording-chain-sync.adapter';
import { InMemoryWorkspaceAccess } from '../../identity/in-memory-workspace-access';
import { InMemoryProviderRepository } from '../../providers/infrastructure/in-memory-provider.repository';
import { InMemoryServiceMetricsAdapter } from '../../providers/infrastructure/in-memory-service-metrics.adapter';
import { ProvidersService } from '../../providers/providers.service';
import { CatalogTrustAdapter } from './catalog-trust.adapter';

describe('CatalogTrustAdapter', () => {
  const workspaceId = 'ws_1';
  const userSubject = 'user-1';

  let repo: InMemoryProviderRepository;
  let adapter: CatalogTrustAdapter;

  beforeEach(() => {
    repo = new InMemoryProviderRepository();
    const access = new InMemoryWorkspaceAccess();
    access.seed({ workspaceId, userSubject, role: 'OWNER' });
    const providers = new ProvidersService(
      repo,
      access,
      new InMemoryServiceMetricsAdapter(),
      new RecordingChainSyncAdapter(),
    );
    adapter = new CatalogTrustAdapter(providers);
  });

  it('fails closed for unknown provider keys', async () => {
    await expect(
      adapter.getProviderTrust({ workspaceId, providerId: 'missing' }),
    ).resolves.toEqual({ verified: false });
  });

  it('requires verified + ACTIVE provider and ACTIVE service', async () => {
    const provider = await repo.createProvider({
      workspaceId,
      name: 'Acme',
      verified: true,
    });
    await repo.createService({
      workspaceId,
      providerId: provider.id,
      externalKey: 'prov_demo',
      name: 'Feed',
      payTo: '0x00000000000000000000000000000000000000a1',
      network: 'eip155:84532',
      actorSubject: 'user-1',
    });

    await expect(
      adapter.getProviderTrust({ workspaceId, providerId: 'prov_demo' }),
    ).resolves.toEqual({ verified: true });

    await repo.setProviderStatus(workspaceId, provider.id, 'PAUSED');
    await expect(
      adapter.getProviderTrust({ workspaceId, providerId: 'prov_demo' }),
    ).resolves.toEqual({ verified: false });
  });

  it('treats verified=false catalog rows as unverified', async () => {
    const provider = await repo.createProvider({
      workspaceId,
      name: 'Shady',
      verified: false,
    });
    await repo.createService({
      workspaceId,
      providerId: provider.id,
      externalKey: 'prov_shady',
      name: 'Feed',
      payTo: '0x00000000000000000000000000000000000000a2',
      network: 'eip155:84532',
      actorSubject: 'user-1',
    });

    await expect(
      adapter.getProviderTrust({ workspaceId, providerId: 'prov_shady' }),
    ).resolves.toEqual({ verified: false });
  });
});
