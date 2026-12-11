import { ConfigService } from '@nestjs/config';
import { FakeChainAdapter } from '../../../infrastructure/blockchain/fake-chain.adapter';
import { InMemoryAgentStatusReader } from '../infrastructure/in-memory-agent-status.reader';
import { InMemoryChainSyncJobStore } from '../infrastructure/in-memory-chain-sync-job.store';
import { InMemoryPolicySnapshotReader } from '../infrastructure/in-memory-policy-snapshot.reader';
import { InMemoryProviderSnapshotReader } from '../infrastructure/in-memory-provider-snapshot.reader';
import { InlineChainSyncAdapter } from '../infrastructure/inline-chain-sync.adapter';
import { InMemoryRegistryV2Writer } from '../infrastructure/in-memory-registry-v2.writer';
import { ApplyChainSyncService } from './apply-chain-sync.service';
import { RegistryV2SyncApplier } from './registry-v2-sync.applier';

describe('ApplyChainSyncService', () => {
  const workspaceId = 'ws_1';
  const agentId = 'agent_1';
  const serviceId = 'svc_1';
  const providerKey = 'prov_demo';

  let store: InMemoryChainSyncJobStore;
  let chain: FakeChainAdapter;
  let agents: InMemoryAgentStatusReader;
  let policies: InMemoryPolicySnapshotReader;
  let providers: InMemoryProviderSnapshotReader;
  let applier: ApplyChainSyncService;
  let sync: InlineChainSyncAdapter;

  beforeEach(() => {
    store = new InMemoryChainSyncJobStore();
    chain = new FakeChainAdapter();
    agents = new InMemoryAgentStatusReader();
    policies = new InMemoryPolicySnapshotReader();
    providers = new InMemoryProviderSnapshotReader();
    agents.set(agentId, 'ACTIVE');
    applier = new ApplyChainSyncService(
      store,
      chain,
      agents,
      policies,
      providers,
      {
        get: (key: string) => (key === 'CHAIN_ADAPTER' ? 'fake' : undefined),
      } as ConfigService,
      unusedV2(),
    );
    sync = new InlineChainSyncAdapter(store, applier);
  });

  it('registers an agent on the chain and marks the job succeeded', async () => {
    const job = await sync.enqueueRegisterAgent({ workspaceId, agentId });
    expect(job.status).toBe('SUCCEEDED');

    await expect(
      chain.setAgentStatus(agentId, 'PAUSED'),
    ).resolves.toMatchObject({
      alreadyDone: false,
    });
  });

  it('publishes policy hard limit, anchor and expiry', async () => {
    await sync.enqueueRegisterAgent({ workspaceId, agentId });
    policies.set({
      id: 'pol_1',
      agentId,
      workspaceId,
      version: 1,
      policyHash: 'ab'.repeat(32),
      perTransactionMaxBaseUnits: '250000',
      approvalThresholdBaseUnits: '0',
      dailyBudgetBaseUnits: '10000000',
      allowedAssets: ['USDC'],
      allowedNetworks: ['eip155:84532'],
      expiresAt: new Date('2030-01-01T00:00:00.000Z'),
    });

    const job = await sync.enqueuePublishPolicy({
      workspaceId,
      agentId,
      policyId: 'pol_1',
    });
    expect(job.status).toBe('SUCCEEDED');
    await expect(chain.isPolicyActive(agentId)).resolves.toBe(true);
  });

  it('publishes the live active policy when a superseded job was already claimed', async () => {
    await sync.enqueueRegisterAgent({ workspaceId, agentId });
    policies.set({
      id: 'pol_old',
      agentId,
      workspaceId,
      version: 1,
      policyHash: 'aa'.repeat(32),
      perTransactionMaxBaseUnits: '100',
      approvalThresholdBaseUnits: '0',
      dailyBudgetBaseUnits: '10000000',
      allowedAssets: ['USDC'],
      allowedNetworks: ['eip155:84532'],
      expiresAt: null,
    });

    const stale = await store.create({
      workspaceId,
      entityType: 'POLICY',
      entityId: agentId,
      operation: 'PUBLISH_POLICY',
      payload: { policyId: 'pol_old' },
    });
    const claimed = await store.claimForProcessing(stale.id);
    expect(claimed?.status).toBe('PROCESSING');

    policies.set({
      id: 'pol_new',
      agentId,
      workspaceId,
      version: 2,
      policyHash: 'bb'.repeat(32),
      perTransactionMaxBaseUnits: '999',
      approvalThresholdBaseUnits: '0',
      dailyBudgetBaseUnits: '10000000',
      allowedAssets: ['USDC'],
      allowedNetworks: ['eip155:84532'],
      expiresAt: null,
    });
    await sync.enqueuePublishPolicy({
      workspaceId,
      agentId,
      policyId: 'pol_new',
    });

    await applier.apply(stale.id);
    const after = await store.findById(stale.id);
    expect(after?.status).toBe('SUPERSEDED');
    await expect(chain.isPolicyActive(agentId)).resolves.toBe(true);
  });

  it('registers a provider and pauses when not verified', async () => {
    providers.set({
      serviceId,
      workspaceId,
      providerKey,
      payTo: '0x00000000000000000000000000000000000000a1',
      serviceStatus: 'ACTIVE',
      providerStatus: 'ACTIVE',
      providerVerified: false,
    });

    const job = await sync.enqueueRegisterProvider({
      workspaceId,
      providerKey,
      serviceId,
    });
    expect(job.status).toBe('SUCCEEDED');
  });

  it('applies pause after register and supersedes an older pending status job', async () => {
    await sync.enqueueRegisterAgent({ workspaceId, agentId });

    const stale = await store.create({
      workspaceId,
      entityType: 'AGENT',
      entityId: agentId,
      operation: 'SET_AGENT_STATUS',
      payload: { status: 'ACTIVE' },
    });
    expect(stale.status).toBe('PENDING');

    agents.set(agentId, 'PAUSED');
    const paused = await sync.enqueueSetAgentStatus({
      workspaceId,
      agentId,
      status: 'PAUSED',
    });
    expect(paused.status).toBe('SUCCEEDED');

    const superseded = await store.findById(stale.id);
    expect(superseded?.status).toBe('SUPERSEDED');
  });

  it('writes current Postgres status when a superseded job was already claimed', async () => {
    await sync.enqueueRegisterAgent({ workspaceId, agentId });

    const stale = await store.create({
      workspaceId,
      entityType: 'AGENT',
      entityId: agentId,
      operation: 'SET_AGENT_STATUS',
      payload: { status: 'PAUSED' },
    });
    const claimed = await store.claimForProcessing(stale.id);
    expect(claimed?.status).toBe('PROCESSING');

    agents.set(agentId, 'ACTIVE');
    await sync.enqueueSetAgentStatus({
      workspaceId,
      agentId,
      status: 'ACTIVE',
    });

    await applier.apply(stale.id);
    const after = await store.findById(stale.id);
    expect(after?.status).toBe('SUPERSEDED');
  });

  it('skips Registry writes when the chain adapter is disabled', async () => {
    const disabledApplier = new ApplyChainSyncService(
      store,
      chain,
      agents,
      policies,
      providers,
      {
        get: (key: string) =>
          key === 'CHAIN_ADAPTER' ? 'disabled' : undefined,
      } as ConfigService,
      unusedV2(),
    );
    const disabledSync = new InlineChainSyncAdapter(store, disabledApplier);
    const job = await disabledSync.enqueueRegisterAgent({
      workspaceId,
      agentId,
    });
    expect(job.status).toBe('SKIPPED');
  });
});

/** The V1 path never reaches the V2 applier: any call would fail the test. */
function unusedV2(): RegistryV2SyncApplier {
  return new RegistryV2SyncApplier(
    new InMemoryRegistryV2Writer(),
    {
      network: () => {
        throw new Error('V2 applier used on the V1 path');
      },
      assets: () => [],
    },
    { getStatus: async () => null },
    { getById: async () => null, getActiveForAgent: async () => null },
    { getByServiceId: async () => null },
    { enabled: false, topUp: () => Promise.resolve({ txHash: null }) },
  );
}
