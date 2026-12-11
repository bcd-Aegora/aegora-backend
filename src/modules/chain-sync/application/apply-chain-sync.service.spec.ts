import { ConfigService } from '@nestjs/config';
import { getAddress } from 'ethers';
import { ChainDisabledError } from '../../../infrastructure/blockchain/chain.errors';
import { FakeChainAdapter } from '../../../infrastructure/blockchain/fake-chain.adapter';
import { InMemoryAgentStatusReader } from '../infrastructure/in-memory-agent-status.reader';
import { InMemoryChainSyncJobStore } from '../infrastructure/in-memory-chain-sync-job.store';
import { InMemoryPolicySnapshotReader } from '../infrastructure/in-memory-policy-snapshot.reader';
import { InMemoryProviderSnapshotReader } from '../infrastructure/in-memory-provider-snapshot.reader';
import { InMemoryWorkspaceApproverChain } from '../infrastructure/in-memory-workspace-approver-chain.adapter';
import { InMemoryWorkspaceApproverSnapshotReader } from '../infrastructure/in-memory-workspace-approver-snapshot.reader';
import { InlineChainSyncAdapter } from '../infrastructure/inline-chain-sync.adapter';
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
  let approverSnapshots: InMemoryWorkspaceApproverSnapshotReader;
  let approverChain: InMemoryWorkspaceApproverChain;
  let applier: ApplyChainSyncService;
  let sync: InlineChainSyncAdapter;

  beforeEach(() => {
    store = new InMemoryChainSyncJobStore();
    chain = new FakeChainAdapter();
    agents = new InMemoryAgentStatusReader();
    policies = new InMemoryPolicySnapshotReader();
    providers = new InMemoryProviderSnapshotReader();
    approverSnapshots = new InMemoryWorkspaceApproverSnapshotReader();
    approverChain = new InMemoryWorkspaceApproverChain();
    agents.set(agentId, 'ACTIVE');
    applier = new ApplyChainSyncService(
      store,
      chain,
      agents,
      policies,
      providers,
      approverSnapshots,
      approverChain,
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

  it('publishes the live active policy when a superseded job was already claimed', async () => {
    await sync.enqueueRegisterAgent({ workspaceId, agentId });
    policies.set({
      id: 'pol_old',
      agentId,
      workspaceId,
      version: 1,
      policyHash: 'aa'.repeat(32),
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
      approverSnapshots,
      approverChain,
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

  describe('SET_WORKSPACE_APPROVERS', () => {
    const approverA = '0x00000000000000000000000000000000000000a1';
    const approverB = '0x00000000000000000000000000000000000000b2';
    const removed = '0x00000000000000000000000000000000000000c3';

    it('activates new approvers, then sets the threshold, then deactivates removed ones', async () => {
      await approverChain.setApprover({
        workspaceId,
        approver: removed,
        active: true,
      });
      approverSnapshots.set({
        workspaceId,
        threshold: 2,
        approvers: [
          { address: approverA, active: true },
          { address: approverB, active: true },
          { address: removed, active: false },
        ],
      });
      const before = approverChain.writes.length;

      const job = await sync.enqueueSetWorkspaceApprovers({ workspaceId });

      expect(job.status).toBe('SUCCEEDED');
      expect(approverChain.writes.slice(before)).toEqual([
        `activate:${getAddress(approverA)}`,
        `activate:${getAddress(approverB)}`,
        'threshold:2',
        `deactivate:${getAddress(removed)}`,
      ]);
      expect(approverChain.activeApprovers(workspaceId)).toEqual(
        [getAddress(approverA), getAddress(approverB)].sort(),
      );
      expect(approverChain.thresholds.get(workspaceId)).toBe(2);
    });

    it('is idempotent: a repeat reconcile writes nothing new', async () => {
      approverSnapshots.set({
        workspaceId,
        threshold: 1,
        approvers: [{ address: approverA, active: true }],
      });
      await sync.enqueueSetWorkspaceApprovers({ workspaceId });
      const before = approverChain.writes.length;

      const job = await sync.enqueueSetWorkspaceApprovers({ workspaceId });

      expect(job.status).toBe('SUCCEEDED');
      expect(approverChain.writes.length).toBe(before);
    });

    it('still reconciles approvers when the V1 chain adapter is disabled', async () => {
      const v2Applier = new ApplyChainSyncService(
        store,
        chain,
        agents,
        policies,
        providers,
        approverSnapshots,
        approverChain,
        {
          get: (key: string) =>
            key === 'CHAIN_ADAPTER' ? 'disabled' : undefined,
        } as ConfigService,
      );
      const v2Sync = new InlineChainSyncAdapter(store, v2Applier);
      approverSnapshots.set({
        workspaceId,
        threshold: 1,
        approvers: [{ address: approverA, active: true }],
      });

      const job = await v2Sync.enqueueSetWorkspaceApprovers({ workspaceId });

      expect(job.status).toBe('SUCCEEDED');
      expect(approverChain.activeApprovers(workspaceId)).toEqual([
        getAddress(approverA),
      ]);
    });

    it('is SKIPPED, not FAILED, when the V2 Registry is not configured', async () => {
      const notConfigured = {
        setApprover: async () => {
          throw new ChainDisabledError(
            'PAYMENT_MANAGER_MODE is not rpc-v2; Registry approver write not required',
          );
        },
        setThreshold: async () => {
          throw new ChainDisabledError(
            'PAYMENT_MANAGER_MODE is not rpc-v2; Registry approver write not required',
          );
        },
      };
      const skippingApplier = new ApplyChainSyncService(
        store,
        chain,
        agents,
        policies,
        providers,
        approverSnapshots,
        notConfigured,
        { get: () => 'fake' } as unknown as ConfigService,
      );
      const skippingSync = new InlineChainSyncAdapter(store, skippingApplier);
      approverSnapshots.set({
        workspaceId,
        threshold: 1,
        approvers: [{ address: approverA, active: true }],
      });

      const job = await skippingSync.enqueueSetWorkspaceApprovers({
        workspaceId,
      });

      expect(job.status).toBe('SKIPPED');
      const stored = await store.findById(job.id);
      expect(stored?.lastError).toMatch(/rpc-v2/);
    });

    it('does not write for a reconcile job that was superseded before it ran', async () => {
      const stale = await store.create({
        workspaceId,
        entityType: 'WORKSPACE',
        entityId: workspaceId,
        operation: 'SET_WORKSPACE_APPROVERS',
        payload: {},
      });
      await store.claimForProcessing(stale.id);
      approverSnapshots.set({
        workspaceId,
        threshold: 1,
        approvers: [{ address: approverA, active: true }],
      });
      await sync.enqueueSetWorkspaceApprovers({ workspaceId });
      const before = approverChain.writes.length;

      await applier.apply(stale.id);

      expect(approverChain.writes.length).toBe(before);
      expect((await store.findById(stale.id))?.status).toBe('SUPERSEDED');
    });
  });
});
