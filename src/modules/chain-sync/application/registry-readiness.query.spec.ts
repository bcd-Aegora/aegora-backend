import { InMemoryChainSyncJobStore } from '../infrastructure/in-memory-chain-sync-job.store';
import { InMemoryPolicySnapshotReader } from '../infrastructure/in-memory-policy-snapshot.reader';
import type {
  ChainSyncEntityType,
  ChainSyncStoredJob,
} from '../ports/chain-sync-job.store';
import type { ChainSyncOperation } from '../ports/chain-sync.port';
import { RegistryReadinessQuery } from './registry-readiness.query';

type Status = ChainSyncStoredJob['status'];

describe('RegistryReadinessQuery', () => {
  const workspaceId = 'ws_1';
  const agentId = 'agent_1';
  const providerKey = 'prov_1';
  const input = { workspaceId, agentId, providerKey, policyVersion: 2 };

  let store: InMemoryChainSyncJobStore;
  let policies: InMemoryPolicySnapshotReader;
  let query: RegistryReadinessQuery;

  async function job(
    entityType: ChainSyncEntityType,
    entityId: string,
    operation: ChainSyncOperation,
    status: Status,
    options: { payload?: Record<string, unknown>; ws?: string } = {},
  ): Promise<string> {
    const created = await store.create({
      workspaceId: options.ws ?? workspaceId,
      entityType,
      entityId,
      operation,
      payload: options.payload,
    });
    if (status === 'PENDING') return created.id;
    await store.claimForProcessing(created.id);
    if (status === 'SUCCEEDED') await store.markSucceeded(created.id, '0x1');
    if (status === 'FAILED') await store.markFailed(created.id, 'boom');
    if (status === 'SKIPPED') await store.markSkipped(created.id, 'disabled');
    return created.id;
  }

  function policyVersion(id: string, version: number) {
    policies.set({
      id,
      agentId,
      workspaceId,
      version,
      policyHash: 'ab'.repeat(32),
      perTransactionMaxBaseUnits: '1',
      approvalThresholdBaseUnits: '1',
      dailyBudgetBaseUnits: '10000000',
      allowedAssets: [],
      allowedNetworks: [],
      expiresAt: null,
    });
  }

  /** Everything a payment needs, synced. */
  async function allSynced(): Promise<void> {
    policyVersion('pol_2', 2);
    await job('AGENT', agentId, 'REGISTER_AGENT', 'SUCCEEDED');
    await job('POLICY', agentId, 'PUBLISH_POLICY', 'SUCCEEDED', {
      payload: { policyId: 'pol_2' },
    });
    await job('PROVIDER', providerKey, 'REGISTER_PROVIDER', 'SUCCEEDED');
  }

  beforeEach(() => {
    store = new InMemoryChainSyncJobStore();
    policies = new InMemoryPolicySnapshotReader();
    query = new RegistryReadinessQuery(store, policies);
  });

  it('is READY when registration, policy and provider have synced', async () => {
    await allSynced();
    await expect(query.check(input)).resolves.toEqual({ state: 'READY' });
  });

  it('points at the backfill when the agent was never synced', async () => {
    await expect(query.check(input)).resolves.toEqual({
      state: 'FAILED',
      detail:
        'Agent agent_1 was never registered on the V2 Registry: run `npm run chain:v2-backfill`',
    });
  });

  it('treats a registration skipped before V2 as never synced', async () => {
    await job('AGENT', agentId, 'REGISTER_AGENT', 'SKIPPED');
    await expect(query.check(input)).resolves.toMatchObject({
      state: 'FAILED',
      detail: expect.stringContaining('never registered'),
    });
  });

  it('is PENDING while the agent registration is queued', async () => {
    const id = await job('AGENT', agentId, 'REGISTER_AGENT', 'PENDING');
    await expect(query.check(input)).resolves.toEqual({
      state: 'PENDING',
      detail: `Agent agent_1 registration is still syncing to the V2 Registry (job ${id})`,
    });
  });

  it('reports a failed job with its error', async () => {
    const id = await job('AGENT', agentId, 'REGISTER_AGENT', 'FAILED');
    await expect(query.check(input)).resolves.toEqual({
      state: 'FAILED',
      detail: `Agent agent_1 registration failed to sync to the V2 Registry (job ${id}): boom`,
    });
  });

  it('keeps an earlier successful registration over a later failed rerun', async () => {
    await allSynced();
    await job('AGENT', agentId, 'REGISTER_AGENT', 'FAILED');
    await expect(query.check(input)).resolves.toEqual({ state: 'READY' });
  });

  it('is PENDING while the latest agent status change is queued', async () => {
    await allSynced();
    await job('AGENT', agentId, 'SET_AGENT_STATUS', 'SUCCEEDED');
    await job('AGENT', agentId, 'SET_AGENT_STATUS', 'PENDING');
    await expect(query.check(input)).resolves.toMatchObject({
      state: 'PENDING',
      detail: expect.stringContaining('Agent agent_1 status change'),
    });
  });

  it('is PENDING when the anchored policy is older than the decision', async () => {
    await allSynced();
    policyVersion('pol_1', 1);
    // Overwrite the policy job with one for v1.
    await job('POLICY', agentId, 'PUBLISH_POLICY', 'SUCCEEDED', {
      payload: { policyId: 'pol_1' },
    });
    await expect(query.check(input)).resolves.toEqual({
      state: 'PENDING',
      detail: 'Policy v2 for agent agent_1 is not on the V2 Registry yet',
    });
  });

  it('is FAILED when the latest policy publish failed', async () => {
    await allSynced();
    await job('POLICY', agentId, 'PUBLISH_POLICY', 'FAILED', {
      payload: { policyId: 'pol_2' },
    });
    await expect(query.check(input)).resolves.toMatchObject({
      state: 'FAILED',
      detail: expect.stringContaining('Policy v2 for agent agent_1 failed'),
    });
  });

  it('is PENDING while the provider status change is queued', async () => {
    await allSynced();
    await job('PROVIDER', providerKey, 'SET_PROVIDER_STATUS', 'PENDING');
    await expect(query.check(input)).resolves.toMatchObject({
      state: 'PENDING',
      detail: expect.stringContaining('Provider prov_1 status change'),
    });
  });

  it('ignores another workspace that uses the same provider key', async () => {
    policyVersion('pol_2', 2);
    await job('AGENT', agentId, 'REGISTER_AGENT', 'SUCCEEDED');
    await job('POLICY', agentId, 'PUBLISH_POLICY', 'SUCCEEDED', {
      payload: { policyId: 'pol_2' },
    });
    await job('PROVIDER', providerKey, 'REGISTER_PROVIDER', 'SUCCEEDED', {
      ws: 'ws_other',
    });
    await expect(query.check(input)).resolves.toMatchObject({
      state: 'FAILED',
      detail: expect.stringContaining('Provider prov_1 was never registered'),
    });
  });
});
