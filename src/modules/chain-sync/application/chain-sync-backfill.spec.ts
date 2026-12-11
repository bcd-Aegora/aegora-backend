import { ConfigService } from '@nestjs/config';
import { ChainRevertError } from '../../../infrastructure/blockchain/chain.errors';
import { FakeChainAdapter } from '../../../infrastructure/blockchain/fake-chain.adapter';
import { BullmqChainSyncAdapter } from '../infrastructure/bullmq-chain-sync.adapter';
import { InMemoryAgentStatusReader } from '../infrastructure/in-memory-agent-status.reader';
import { InMemoryChainSyncJobStore } from '../infrastructure/in-memory-chain-sync-job.store';
import { InMemoryPolicySnapshotReader } from '../infrastructure/in-memory-policy-snapshot.reader';
import { InMemoryProviderSnapshotReader } from '../infrastructure/in-memory-provider-snapshot.reader';
import { InMemoryRegistryV2Writer } from '../infrastructure/in-memory-registry-v2.writer';
import { InlineChainSyncAdapter } from '../infrastructure/inline-chain-sync.adapter';
import type {
  BackfillSource,
  LifecycleStatus,
} from '../ports/backfill-source.port';
import { ApplyChainSyncService } from './apply-chain-sync.service';
import { ChainSyncBackfill } from './chain-sync-backfill';
import { RegistryV2SyncApplier } from './registry-v2-sync.applier';

const USDC = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';
const PAY_TO = '0x2222222222222222222222222222222222222222';

describe('ChainSyncBackfill', () => {
  let store: InMemoryChainSyncJobStore;
  let registry: InMemoryRegistryV2Writer;
  let agentStatuses: InMemoryAgentStatusReader;
  let policySnapshots: InMemoryPolicySnapshotReader;
  let providerSnapshots: InMemoryProviderSnapshotReader;
  let sync: InlineChainSyncAdapter;
  let data: {
    agents: Array<{ id: string; workspaceId: string; status: LifecycleStatus }>;
    policies: Array<{ id: string; agentId: string; workspaceId: string }>;
    services: Array<{
      id: string;
      workspaceId: string;
      externalKey: string;
      status: LifecycleStatus;
    }>;
  };

  const source: BackfillSource = {
    agents: (ws) =>
      Promise.resolve(data.agents.filter((a) => !ws || a.workspaceId === ws)),
    activePolicies: (ws) =>
      Promise.resolve(data.policies.filter((p) => !ws || p.workspaceId === ws)),
    services: (ws) =>
      Promise.resolve(data.services.filter((s) => !ws || s.workspaceId === ws)),
  };

  function agent(id: string, status: LifecycleStatus = 'ACTIVE', ws = 'ws_1') {
    data.agents.push({ id, workspaceId: ws, status });
    agentStatuses.set(id, status);
  }

  function policy(agentId: string, ws = 'ws_1') {
    const id = `pol_${agentId}`;
    data.policies.push({ id, agentId, workspaceId: ws });
    policySnapshots.set({
      id,
      agentId,
      workspaceId: ws,
      version: 1,
      policyHash: 'ab'.repeat(32),
      perTransactionMaxBaseUnits: '5000000',
      approvalThresholdBaseUnits: '1000000',
      dailyBudgetBaseUnits: '10000000',
      allowedAssets: ['USDC'],
      allowedNetworks: ['eip155:84532'],
      expiresAt: null,
    });
  }

  function service(id: string, status: LifecycleStatus = 'ACTIVE') {
    data.services.push({
      id,
      workspaceId: 'ws_1',
      externalKey: `key_${id}`,
      status,
    });
    providerSnapshots.set({
      serviceId: id,
      workspaceId: 'ws_1',
      providerKey: `key_${id}`,
      payTo: PAY_TO,
      serviceStatus: status,
      providerStatus: 'ACTIVE',
      providerVerified: true,
    });
  }

  function backfill(port = sync) {
    return new ChainSyncBackfill(source, port, store);
  }

  beforeEach(() => {
    data = { agents: [], policies: [], services: [] };
    store = new InMemoryChainSyncJobStore();
    registry = new InMemoryRegistryV2Writer();
    registry.allowAsset(USDC);
    agentStatuses = new InMemoryAgentStatusReader();
    policySnapshots = new InMemoryPolicySnapshotReader();
    providerSnapshots = new InMemoryProviderSnapshotReader();
    const v2 = new RegistryV2SyncApplier(
      registry,
      {
        network: () => 'eip155:84532',
        assets: () => [{ symbol: 'USDC', address: USDC }],
      },
      agentStatuses,
      policySnapshots,
      providerSnapshots,
      { enabled: false, topUp: () => Promise.resolve({ txHash: null }) },
    );
    const applier = new ApplyChainSyncService(
      store,
      new FakeChainAdapter(),
      agentStatuses,
      policySnapshots,
      providerSnapshots,
      {
        get: (key: string) =>
          key === 'PAYMENT_MANAGER_MODE' ? 'rpc-v2' : undefined,
      } as ConfigService,
      v2,
    );
    sync = new InlineChainSyncAdapter(store, applier);
  });

  it('registers first, then syncs status and policy, and reports success', async () => {
    agent('agt_1');
    policy('agt_1');
    agent('agt_2', 'PAUSED');
    service('svc_1');

    const report = await backfill().run();

    expect(report.planned).toEqual({
      agents: 2,
      services: 1,
      policies: 1,
      skippedRevoked: 0,
    });
    expect(report.problems).toEqual([]);
    expect(report.unfinished).toBe(0);
    expect(report.results).toEqual({
      REGISTER_AGENT: { SUCCEEDED: 2 },
      REGISTER_PROVIDER: { SUCCEEDED: 1 },
      SET_AGENT_STATUS: { SUCCEEDED: 2 },
      PUBLISH_POLICY: { SUCCEEDED: 1 },
      SET_PROVIDER_STATUS: { SUCCEEDED: 1 },
    });

    const operations = store.list().map((job) => job.operation);
    const lastRegistration = Math.max(
      operations.lastIndexOf('REGISTER_AGENT'),
      operations.lastIndexOf('REGISTER_PROVIDER'),
    );
    const firstDependent = operations.findIndex(
      (op) => !op.startsWith('REGISTER_'),
    );
    expect(lastRegistration).toBeLessThan(firstDependent);

    expect(registry.agents.get('agt_2')?.status).toBe('PAUSED');
    expect(registry.policies.has('agt_1')).toBe(true);
  });

  it('skips revoked agents and services', async () => {
    agent('agt_live');
    agent('agt_gone', 'REVOKED');
    service('svc_gone', 'REVOKED');

    const report = await backfill().run();

    expect(report.planned.skippedRevoked).toBe(2);
    expect(registry.agents.has('agt_gone')).toBe(false);
    expect(registry.providers.size).toBe(0);
  });

  it('limits the run to one workspace', async () => {
    agent('agt_a', 'ACTIVE', 'ws_1');
    agent('agt_b', 'ACTIVE', 'ws_2');

    await backfill().run({ workspaceId: 'ws_2' });

    expect([...registry.agents.keys()]).toEqual(['agt_b']);
  });

  it('enqueues nothing on a dry run', async () => {
    agent('agt_1');
    policy('agt_1');

    const report = await backfill().run({ dryRun: true });

    expect(report.planned.agents).toBe(1);
    expect(store.list()).toEqual([]);
  });

  it('does not sync dependents of a failed registration, and reports it', async () => {
    agent('agt_1');
    policy('agt_1');
    // The registrar key lacks its role: a final revert.
    jest
      .spyOn(registry, 'registerAgent')
      .mockRejectedValue(
        new ChainRevertError(
          'AccessControlUnauthorizedAccount(address,bytes32)',
          'AegoraRegistry',
          'registerAgent',
        ),
      );

    const report = await backfill().run();

    expect(report.problems).toEqual([
      expect.objectContaining({
        operation: 'REGISTER_AGENT',
        entityId: 'agt_1',
        status: 'FAILED',
        lastError: expect.stringContaining('AccessControlUnauthorizedAccount'),
      }),
    ]);
    expect(store.list().map((job) => job.operation)).toEqual([
      'REGISTER_AGENT',
    ]);
  });

  it('is safe to rerun: the second run sends no chain writes', async () => {
    agent('agt_1');
    policy('agt_1');
    service('svc_1');

    await backfill().run();
    const writes = registry.writes().length;
    const second = await backfill().run();

    expect(second.problems).toEqual([]);
    expect(registry.writes()).toHaveLength(writes);
  });

  it('reports jobs that did not finish before the phase timed out', async () => {
    agent('agt_1');
    // Stored but never applied: no worker picks the jobs up.
    const idle = new BullmqChainSyncAdapter(store, {
      dispatch: () => Promise.resolve(true),
    });

    const report = await backfill(idle as never).run({
      phaseTimeoutMs: 0,
      sleep: () => Promise.resolve(),
    });

    expect(report.unfinished).toBe(1);
    expect(report.results).toEqual({ REGISTER_AGENT: { PENDING: 1 } });
  });
});
