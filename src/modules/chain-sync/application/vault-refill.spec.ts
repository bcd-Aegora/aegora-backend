import { InMemoryPolicySnapshotReader } from '../infrastructure/in-memory-policy-snapshot.reader';
import { InMemoryVaultFunder } from '../infrastructure/in-memory-vault-funder';
import type { ChainSyncPort } from '../ports/chain-sync.port';
import { VaultRefill } from './vault-refill';

describe('VaultRefill', () => {
  function setup(enabled: boolean) {
    const funder = new InMemoryVaultFunder();
    funder.enabled = enabled;
    const policies = new InMemoryPolicySnapshotReader();
    const enqueuePublishPolicy = jest.fn().mockResolvedValue({ id: 'job_1' });
    const refill = new VaultRefill(funder, policies, {
      enqueuePublishPolicy,
    } as unknown as ChainSyncPort);
    return { policies, enqueuePublishPolicy, refill };
  }

  it('queues the agent policy sync, which tops the vault up', async () => {
    const { policies, enqueuePublishPolicy, refill } = setup(true);
    policies.set({
      id: 'pol_1',
      agentId: 'agt_1',
      workspaceId: 'ws_1',
      version: 2,
      policyHash: 'ab'.repeat(32),
      perTransactionMaxBaseUnits: '5000000',
      approvalThresholdBaseUnits: '1000000',
      dailyBudgetBaseUnits: '10000000',
      allowedAssets: ['USDC'],
      allowedNetworks: ['eip155:84532'],
      expiresAt: null,
    });

    await refill.request({ workspaceId: 'ws_1', agentId: 'agt_1' });

    expect(enqueuePublishPolicy).toHaveBeenCalledWith({
      workspaceId: 'ws_1',
      agentId: 'agt_1',
      policyId: 'pol_1',
    });
  });

  it('does nothing when automatic funding is off', async () => {
    const { enqueuePublishPolicy, refill } = setup(false);
    await refill.request({ workspaceId: 'ws_1', agentId: 'agt_1' });
    expect(enqueuePublishPolicy).not.toHaveBeenCalled();
  });

  it('does nothing for an agent without an active policy', async () => {
    const { enqueuePublishPolicy, refill } = setup(true);
    await refill.request({ workspaceId: 'ws_1', agentId: 'agt_none' });
    expect(enqueuePublishPolicy).not.toHaveBeenCalled();
  });
});
