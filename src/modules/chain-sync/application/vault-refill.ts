import { Inject, Injectable, Logger } from '@nestjs/common';
import { CHAIN_SYNC_PORT, type ChainSyncPort } from '../ports/chain-sync.port';
import {
  POLICY_SNAPSHOT_READER,
  type PolicySnapshotReader,
} from '../ports/policy-snapshot.reader';
import { VAULT_FUNDER, type VaultFunder } from '../ports/vault-funder.port';

/**
 * After a payment settles, queues the agent's policy sync again so automatic
 * vault funding tops its balance back up. A no-op when funding is off. The
 * sync job re-reads current state, so repeated requests are harmless.
 */
@Injectable()
export class VaultRefill {
  private readonly logger = new Logger(VaultRefill.name);

  constructor(
    @Inject(VAULT_FUNDER) private readonly funder: VaultFunder,
    @Inject(POLICY_SNAPSHOT_READER)
    private readonly policies: PolicySnapshotReader,
    @Inject(CHAIN_SYNC_PORT) private readonly sync: ChainSyncPort,
  ) {}

  async request(input: {
    workspaceId: string;
    agentId: string;
  }): Promise<void> {
    if (!this.funder.enabled) return;
    const policy = await this.policies.getActiveForAgent(input.agentId);
    if (!policy) return;
    await this.sync.enqueuePublishPolicy({
      workspaceId: input.workspaceId,
      agentId: input.agentId,
      policyId: policy.id,
    });
    this.logger.log(`Vault refill queued for agent ${input.agentId}`);
  }
}
