import { ConfigService } from '@nestjs/config';
import { FakeChainAdapter } from '../../../infrastructure/blockchain/fake-chain.adapter';
import { InMemoryAgentStatusReader } from '../infrastructure/in-memory-agent-status.reader';
import { InMemoryChainSyncJobStore } from '../infrastructure/in-memory-chain-sync-job.store';
import { InlineChainSyncAdapter } from '../infrastructure/inline-chain-sync.adapter';
import { ApplyChainSyncService } from './apply-chain-sync.service';

describe('ApplyChainSyncService', () => {
  const workspaceId = 'ws_1';
  const agentId = 'agent_1';

  let store: InMemoryChainSyncJobStore;
  let chain: FakeChainAdapter;
  let agents: InMemoryAgentStatusReader;
  let applier: ApplyChainSyncService;
  let sync: InlineChainSyncAdapter;

  beforeEach(() => {
    store = new InMemoryChainSyncJobStore();
    chain = new FakeChainAdapter();
    agents = new InMemoryAgentStatusReader();
    agents.set(agentId, 'ACTIVE');
    applier = new ApplyChainSyncService(store, chain, agents, {
      get: (key: string) => (key === 'CHAIN_ADAPTER' ? 'fake' : undefined),
    } as ConfigService);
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

  it('applies pause after register and supersedes an older pending status job', async () => {
    await sync.enqueueRegisterAgent({ workspaceId, agentId });

    const stale = await store.create({
      workspaceId,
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

    // Stale row was superseded while "in flight"; applying it must no-op.
    await applier.apply(stale.id);
    const after = await store.findById(stale.id);
    expect(after?.status).toBe('SUPERSEDED');
  });

  it('skips Registry writes when the chain adapter is disabled', async () => {
    const disabledApplier = new ApplyChainSyncService(store, chain, agents, {
      get: (key: string) => (key === 'CHAIN_ADAPTER' ? 'disabled' : undefined),
    } as ConfigService);
    const disabledSync = new InlineChainSyncAdapter(store, disabledApplier);
    const job = await disabledSync.enqueueRegisterAgent({
      workspaceId,
      agentId,
    });
    expect(job.status).toBe('SKIPPED');
  });
});
