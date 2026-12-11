import { InMemoryVaultFunder } from '../infrastructure/in-memory-vault-funder';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ChainRevertError } from '../../../infrastructure/blockchain/chain.errors';
import { FakeChainAdapter } from '../../../infrastructure/blockchain/fake-chain.adapter';
import { InMemoryAgentStatusReader } from '../infrastructure/in-memory-agent-status.reader';
import { InMemoryChainSyncJobStore } from '../infrastructure/in-memory-chain-sync-job.store';
import { InMemoryPolicySnapshotReader } from '../infrastructure/in-memory-policy-snapshot.reader';
import { InMemoryProviderSnapshotReader } from '../infrastructure/in-memory-provider-snapshot.reader';
import { InMemoryRegistryV2Writer } from '../infrastructure/in-memory-registry-v2.writer';
import { InlineChainSyncAdapter } from '../infrastructure/inline-chain-sync.adapter';
import type { PolicySnapshot } from '../ports/policy-snapshot.reader';
import { ApplyChainSyncService } from './apply-chain-sync.service';
import { RegistryV2SyncApplier } from './registry-v2-sync.applier';

const USDC = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';
const EURC = '0x808456652fdB597867f38412077A9182bf77359F';

describe('Registry V2 sync (PAYMENT_MANAGER_MODE=rpc-v2)', () => {
  const workspaceId = 'ws_1';
  const agentId = 'agent_1';
  const serviceId = 'svc_1';
  const providerKey = 'prov_demo';

  let store: InMemoryChainSyncJobStore;
  let v1Chain: FakeChainAdapter;
  let registry: InMemoryRegistryV2Writer;
  let agents: InMemoryAgentStatusReader;
  let policies: InMemoryPolicySnapshotReader;
  let providers: InMemoryProviderSnapshotReader;
  let catalog: Array<{ symbol: string; address: string }>;
  let sync: InlineChainSyncAdapter;
  let service: ApplyChainSyncService;
  let funder: InMemoryVaultFunder;

  function policy(overrides: Partial<PolicySnapshot> = {}): PolicySnapshot {
    return {
      id: 'pol_1',
      agentId,
      workspaceId,
      version: 1,
      policyHash: 'ab'.repeat(32),
      perTransactionMaxBaseUnits: '5000000',
      approvalThresholdBaseUnits: '1000000',
      dailyBudgetBaseUnits: '10000000',
      allowedAssets: ['USDC'],
      allowedNetworks: ['eip155:84532'],
      expiresAt: null,
      ...overrides,
    };
  }

  async function publish(): Promise<string> {
    const job = await sync.enqueuePublishPolicy({
      workspaceId,
      agentId,
      policyId: 'pol_1',
    });
    return (await store.findById(job.id))!.status;
  }

  beforeEach(() => {
    store = new InMemoryChainSyncJobStore();
    v1Chain = new FakeChainAdapter();
    registry = new InMemoryRegistryV2Writer();
    registry.allowAsset(USDC);
    agents = new InMemoryAgentStatusReader();
    policies = new InMemoryPolicySnapshotReader();
    providers = new InMemoryProviderSnapshotReader();
    catalog = [{ symbol: 'USDC', address: USDC }];
    agents.set(agentId, 'ACTIVE');
    funder = new InMemoryVaultFunder();
    funder.enabled = false;

    const v2 = new RegistryV2SyncApplier(
      registry,
      { network: () => 'eip155:84532', assets: () => catalog },
      agents,
      policies,
      providers,
      funder,
    );
    service = new ApplyChainSyncService(
      store,
      v1Chain,
      agents,
      policies,
      providers,
      {
        // CHAIN_ADAPTER stays disabled with V2: the payment mode selects V2.
        get: (key: string) =>
          ({ PAYMENT_MANAGER_MODE: 'rpc-v2', CHAIN_ADAPTER: 'disabled' })[
            key as 'PAYMENT_MANAGER_MODE'
          ],
      } as ConfigService,
      v2,
    );
    sync = new InlineChainSyncAdapter(store, service);
  });

  it('registers an agent in its workspace instead of skipping', async () => {
    const job = await sync.enqueueRegisterAgent({ workspaceId, agentId });

    expect(job.status).toBe('SUCCEEDED');
    expect(registry.agents.get(agentId)).toEqual({
      workspaceId,
      status: 'ACTIVE',
    });
  });

  it('applies a pause made before the agent reached the chain', async () => {
    agents.set(agentId, 'PAUSED');
    await sync.enqueueRegisterAgent({ workspaceId, agentId });

    expect(registry.writes()).toEqual(['registerAgent', 'setAgentStatus']);
    expect(registry.agents.get(agentId)?.status).toBe('PAUSED');
  });

  it('syncs agent status changes', async () => {
    await sync.enqueueRegisterAgent({ workspaceId, agentId });
    agents.set(agentId, 'REVOKED');
    const job = await sync.enqueueSetAgentStatus({
      workspaceId,
      agentId,
      status: 'REVOKED',
    });

    expect(job.status).toBe('SUCCEEDED');
    expect(registry.agents.get(agentId)?.status).toBe('REVOKED');
  });

  it('anchors the policy, then sets hard and autonomous limits from its rules', async () => {
    await sync.enqueueRegisterAgent({ workspaceId, agentId });
    policies.set(policy({ expiresAt: new Date('2030-01-01T00:00:00.000Z') }));

    expect(await publish()).toBe('SUCCEEDED');
    expect(registry.writes()).toEqual([
      'registerAgent',
      'anchorPolicy',
      'setAgentAssetLimits',
    ]);
    expect(registry.policies.get(agentId)).toEqual({
      agentId,
      policyHash: 'ab'.repeat(32),
      version: 1n,
      expiresAt: BigInt(Date.parse('2030-01-01T00:00:00.000Z') / 1000),
    });
    expect(await registry.getAgentAssetLimit({ agentId, asset: USDC })).toEqual(
      {
        hardLimitBaseUnits: 5_000_000n,
        autonomousLimitBaseUnits: 1_000_000n,
        configured: true,
      },
    );
  });

  describe('automatic vault funding', () => {
    it('is skipped when no Fund Manager key is configured', async () => {
      await sync.enqueueRegisterAgent({ workspaceId, agentId });
      policies.set(policy());

      expect(await publish()).toBe('SUCCEEDED');
      expect(funder.topUps).toEqual([]);
    });

    it('funds the agent from the policy daily budget after its limits are set', async () => {
      funder.enabled = true;
      await sync.enqueueRegisterAgent({ workspaceId, agentId });
      policies.set(policy({ dailyBudgetBaseUnits: '7000000' }));

      expect(await publish()).toBe('SUCCEEDED');
      expect(registry.writes()).toContain('setAgentAssetLimits');
      expect(funder.topUps).toEqual([
        { agentId, asset: USDC, dailyBudgetBaseUnits: 7_000_000n },
      ]);
    });

    it('keeps the job retrying when funding fails, so settlement stays refused', async () => {
      funder.enabled = true;
      funder.failWith = new Error(
        'Automatic vault funding for agent agent_1: 0xabc holds 1.0 USDC, less than the 5.0 USDC deposit.',
      );
      await sync.enqueueRegisterAgent({ workspaceId, agentId });
      policies.set(policy());

      await expect(
        sync.enqueuePublishPolicy({ workspaceId, agentId, policyId: 'pol_1' }),
      ).rejects.toThrow('less than the 5.0 USDC deposit');
      const stored = store
        .list()
        .find((job) => job.operation === 'PUBLISH_POLICY')!;
      // Inline runs one final attempt; the queue retries first. Never SUCCEEDED.
      expect(stored.status).toBe('FAILED');
      expect(stored.lastError).toContain('less than the 5.0 USDC deposit');
    });
  });

  it('anchors a policy without expiry as 0', async () => {
    await sync.enqueueRegisterAgent({ workspaceId, agentId });
    policies.set(policy());

    await publish();
    expect(registry.policies.get(agentId)?.expiresAt).toBe(0n);
  });

  it('closes an asset that a newer policy version no longer allows', async () => {
    registry.allowAsset(EURC);
    catalog.push({ symbol: 'EURC', address: EURC });
    await sync.enqueueRegisterAgent({ workspaceId, agentId });
    policies.set(policy({ allowedAssets: ['USDC', 'EURC'] }));
    await publish();

    policies.set(
      policy({ id: 'pol_2', version: 2, policyHash: 'cd'.repeat(32) }),
    );
    expect(await publish()).toBe('SUCCEEDED');

    expect(await registry.getAgentAssetLimit({ agentId, asset: EURC })).toEqual(
      {
        hardLimitBaseUnits: 0n,
        autonomousLimitBaseUnits: 0n,
        configured: true,
      },
    );
    expect(
      (await registry.getAgentAssetLimit({ agentId, asset: USDC }))
        .hardLimitBaseUnits,
    ).toBe(5_000_000n);
  });

  it('writes nothing for a mapped asset the policy never allowed', async () => {
    registry.allowAsset(EURC);
    catalog.push({ symbol: 'EURC', address: EURC });
    await sync.enqueueRegisterAgent({ workspaceId, agentId });
    policies.set(policy());

    await publish();
    expect(
      (await registry.getAgentAssetLimit({ agentId, asset: EURC })).configured,
    ).toBe(false);
  });

  it('treats the asset symbol and network case-insensitively', async () => {
    await sync.enqueueRegisterAgent({ workspaceId, agentId });
    policies.set(
      policy({ allowedAssets: ['usdc'], allowedNetworks: ['EIP155:84532'] }),
    );

    expect(await publish()).toBe('SUCCEEDED');
    expect(
      (await registry.getAgentAssetLimit({ agentId, asset: USDC })).configured,
    ).toBe(true);
  });

  it.each([
    ['allows another network only', { allowedNetworks: ['eip155:1'] }],
    ['allows no mapped asset', { allowedAssets: ['DAI'] }],
  ])('fails without writing when the policy %s', async (_label, overrides) => {
    await sync.enqueueRegisterAgent({ workspaceId, agentId });
    policies.set(policy(overrides));

    expect(await publish()).toBe('FAILED');
    const failed = store.list().find((j) => j.operation === 'PUBLISH_POLICY');
    expect(failed?.lastError).toContain(
      'Policy pol_1 (v1) allows no asset with an address on eip155:84532',
    );
    expect(registry.writes()).toEqual(['registerAgent']);
  });

  it('fails without writing when governance has not allowed the asset', async () => {
    registry.allowedAssets.clear();
    await sync.enqueueRegisterAgent({ workspaceId, agentId });
    policies.set(policy());

    expect(await publish()).toBe('FAILED');
    expect(store.list().at(-1)?.lastError).toContain(
      `Asset USDC (${USDC}) is not allowed on the Registry`,
    );
    expect(registry.writes()).toEqual(['registerAgent']);
  });

  it('fails an already-expired policy without sending it', async () => {
    await sync.enqueueRegisterAgent({ workspaceId, agentId });
    policies.set(policy({ expiresAt: new Date('2020-01-01T00:00:00.000Z') }));

    expect(await publish()).toBe('FAILED');
    expect(store.list().at(-1)?.lastError).toContain(
      'expired at 2020-01-01T00:00:00.000Z',
    );
    expect(registry.writes()).toEqual(['registerAgent']);
  });

  it('returns a job to PENDING with its error while retries remain', async () => {
    policies.set(policy());
    const created = await store.create({
      workspaceId,
      entityType: 'POLICY',
      entityId: agentId,
      operation: 'PUBLISH_POLICY',
      payload: { policyId: 'pol_1' },
    });

    // The agent is not registered: a chain error the worker will retry.
    await expect(
      service.apply(created.id, { finalAttempt: false }),
    ).rejects.toThrow('UnknownAgent');
    expect(await store.findById(created.id)).toMatchObject({
      status: 'PENDING',
      lastError: 'AegoraRegistry.write: UnknownAgent(bytes32)',
    });

    await expect(
      service.apply(created.id, { finalAttempt: true }),
    ).rejects.toThrow('UnknownAgent');
    expect((await store.findById(created.id))?.status).toBe('FAILED');
  });

  it('marks the job failed and rethrows a chain error so the worker retries', async () => {
    policies.set(policy());
    // The agent is not registered yet: the Registry refuses the anchor.
    await expect(
      sync.enqueuePublishPolicy({ workspaceId, agentId, policyId: 'pol_1' }),
    ).rejects.toThrow('UnknownAgent');
    expect(store.list().at(-1)).toMatchObject({
      status: 'FAILED',
      lastError: 'AegoraRegistry.write: UnknownAgent(bytes32)',
    });
  });

  describe('failure classification', () => {
    let errors: jest.SpyInstance;

    beforeEach(() => {
      errors = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    });

    afterEach(() => errors.mockRestore());

    it('fails a final revert at once, without rethrowing for a retry', async () => {
      await sync.enqueueRegisterAgent({ workspaceId, agentId });
      registry.agents.get(agentId)!.status = 'REVOKED';
      agents.set(agentId, 'ACTIVE');

      const job = await sync.enqueueSetAgentStatus({
        workspaceId,
        agentId,
        status: 'ACTIVE',
      });

      expect(job.status).toBe('FAILED');
      expect(store.list().at(-1)?.lastError).toContain('AgentRevokedTerminal');
      // Resuming is not a restriction: no alert.
      expect(errors.mock.calls.flat().join(' ')).not.toContain('ALERT');
    });

    it('raises an alert when a pause cannot reach the chain', async () => {
      await sync.enqueueRegisterAgent({ workspaceId, agentId });
      jest
        .spyOn(registry, 'setAgentStatus')
        .mockRejectedValue(
          new ChainRevertError(
            'AccessControlUnauthorizedAccount(address,bytes32)',
            'AegoraRegistry',
            'setAgentStatus',
          ),
        );
      agents.set(agentId, 'PAUSED');

      const job = await sync.enqueueSetAgentStatus({
        workspaceId,
        agentId,
        status: 'PAUSED',
      });

      expect(job.status).toBe('FAILED');
      expect(errors.mock.calls.flat().join(' ')).toContain(
        `ALERT chain-sync: a restriction did not reach the on-chain Registry (job ${job.id}, SET_AGENT_STATUS ${agentId})`,
      );
    });

    it('marks a publish superseded when the chain holds a newer version', async () => {
      await sync.enqueueRegisterAgent({ workspaceId, agentId });
      registry.policies.set(agentId, {
        policyHash: 'ff'.repeat(32),
        version: 5n,
        expiresAt: 0n,
      });
      policies.set(policy({ version: 2 }));

      expect(await publish()).toBe('SUPERSEDED');
      expect(store.list().at(-1)?.lastError).toContain(
        'The chain already holds a newer write',
      );
    });
  });

  it('is idempotent when a job is applied again', async () => {
    await sync.enqueueRegisterAgent({ workspaceId, agentId });
    policies.set(policy());
    await publish();
    await publish();

    expect(registry.writes()).toEqual([
      'registerAgent',
      'anchorPolicy',
      'setAgentAssetLimits',
    ]);
  });

  describe('providers', () => {
    function service(
      overrides: Partial<{
        serviceStatus: 'ACTIVE' | 'PAUSED' | 'REVOKED';
        providerVerified: boolean;
      }> = {},
    ) {
      providers.set({
        serviceId,
        workspaceId,
        providerKey,
        payTo: '0x2222222222222222222222222222222222222222',
        serviceStatus: 'ACTIVE',
        providerStatus: 'ACTIVE',
        providerVerified: true,
        ...overrides,
      });
    }

    it('registers a provider under its workspace', async () => {
      service();
      const job = await sync.enqueueRegisterProvider({
        workspaceId,
        providerKey,
        serviceId,
      });

      expect(job.status).toBe('SUCCEEDED');
      expect(registry.providers.get(`${workspaceId}:${providerKey}`)).toEqual({
        payTo: '0x2222222222222222222222222222222222222222',
        status: 'ACTIVE',
      });
    });

    it('registers an unverified provider as paused', async () => {
      service({ providerVerified: false });
      await sync.enqueueRegisterProvider({
        workspaceId,
        providerKey,
        serviceId,
      });

      expect(
        registry.providers.get(`${workspaceId}:${providerKey}`)?.status,
      ).toBe('PAUSED');
    });

    it('syncs a service pause', async () => {
      service();
      await sync.enqueueRegisterProvider({
        workspaceId,
        providerKey,
        serviceId,
      });
      service({ serviceStatus: 'PAUSED' });
      const job = await sync.enqueueSetProviderStatus({
        workspaceId,
        providerKey,
        serviceId,
      });

      expect(job.status).toBe('SUCCEEDED');
      expect(
        registry.providers.get(`${workspaceId}:${providerKey}`)?.status,
      ).toBe('PAUSED');
    });

    it('fails when the service no longer exists', async () => {
      const job = await sync.enqueueRegisterProvider({
        workspaceId,
        providerKey,
        serviceId: 'svc_missing',
      });
      expect(job.status).toBe('FAILED');
    });
  });

  it('never touches the V1 chain adapter', async () => {
    const spy = jest.spyOn(v1Chain, 'registerAgent');
    await sync.enqueueRegisterAgent({ workspaceId, agentId });
    expect(spy).not.toHaveBeenCalled();
  });
});
