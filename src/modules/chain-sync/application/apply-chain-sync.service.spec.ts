import { ConfigService } from '@nestjs/config';
import { FakeChainAdapter } from '../../../infrastructure/blockchain/fake-chain.adapter';
import { InMemoryAgentStatusReader } from '../infrastructure/in-memory-agent-status.reader';
import { InMemoryChainSyncJobStore } from '../infrastructure/in-memory-chain-sync-job.store';
import { InMemoryPolicySnapshotReader } from '../infrastructure/in-memory-policy-snapshot.reader';
import { InMemoryProviderSnapshotReader } from '../infrastructure/in-memory-provider-snapshot.reader';
import { InlineChainSyncAdapter } from '../infrastructure/inline-chain-sync.adapter';
import type { RegistryWriteLock } from '../ports/registry-write-lock';
import { ApplyChainSyncService } from './apply-chain-sync.service';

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
  let registryWriteLock: RegistryWriteLock;
  let applier: ApplyChainSyncService;
  let sync: InlineChainSyncAdapter;

  beforeEach(() => {
    store = new InMemoryChainSyncJobStore();
    chain = new FakeChainAdapter();
    agents = new InMemoryAgentStatusReader();
    policies = new InMemoryPolicySnapshotReader();
    providers = new InMemoryProviderSnapshotReader();
    registryWriteLock = {
      runExclusive: async (_agentId, operation) => operation(),
    };
    agents.set(agentId, 'ACTIVE');
    applier = new ApplyChainSyncService(
      store,
      chain,
      agents,
      policies,
      providers,
      registryWriteLock,
      {
        get: (key: string) => (key === 'CHAIN_ADAPTER' ? 'fake' : undefined),
      } as ConfigService,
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
      approvalThresholdBaseUnits: '100000',
      perTransactionMaxBaseUnits: '250000',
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

  it('serializes policy publishing by agent', async () => {
    const runExclusive = jest.spyOn(registryWriteLock, 'runExclusive');
    await sync.enqueueRegisterAgent({ workspaceId, agentId });
    policies.set({
      id: 'pol_1',
      agentId,
      workspaceId,
      version: 1,
      policyHash: 'ab'.repeat(32),
      approvalThresholdBaseUnits: '100000',
      perTransactionMaxBaseUnits: '250000',
      expiresAt: null,
    });

    await sync.enqueuePublishPolicy({
      workspaceId,
      agentId,
      policyId: 'pol_1',
    });

    expect(runExclusive).toHaveBeenCalledWith(agentId, expect.any(Function));
  });

  it('publishes the live active policy when a superseded job was already claimed', async () => {
    await sync.enqueueRegisterAgent({ workspaceId, agentId });
    policies.set({
      id: 'pol_old',
      agentId,
      workspaceId,
      version: 1,
      policyHash: 'aa'.repeat(32),
      approvalThresholdBaseUnits: '50',
      perTransactionMaxBaseUnits: '100',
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
      approvalThresholdBaseUnits: '500',
      perTransactionMaxBaseUnits: '999',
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
      registryWriteLock,
      {
        get: (key: string) =>
          key === 'CHAIN_ADAPTER' ? 'disabled' : undefined,
      } as ConfigService,
    );
    const disabledSync = new InlineChainSyncAdapter(store, disabledApplier);
    const job = await disabledSync.enqueueRegisterAgent({
      workspaceId,
      agentId,
    });
    expect(job.status).toBe('SKIPPED');
  });
});
