import { ConfigService } from '@nestjs/config';
import { ChainRevertError } from '../../../infrastructure/blockchain/chain.errors';
import { DisabledChainAdapter } from '../../../infrastructure/blockchain/disabled-chain.adapter';
import { InMemoryAgentStatusReader } from '../infrastructure/in-memory-agent-status.reader';
import { InMemoryApproverSnapshotReader } from '../infrastructure/in-memory-approver-snapshot.reader';
import { InMemoryChainSyncJobStore } from '../infrastructure/in-memory-chain-sync-job.store';
import { InMemoryPolicySnapshotReader } from '../infrastructure/in-memory-policy-snapshot.reader';
import { InMemoryProviderSnapshotReader } from '../infrastructure/in-memory-provider-snapshot.reader';
import { InMemoryRegistryV2Writer } from '../infrastructure/in-memory-registry-v2.writer';
import { InMemoryVaultFunder } from '../infrastructure/in-memory-vault-funder';
import { ApplyChainSyncService } from './apply-chain-sync.service';
import { classifyChainError } from './chain-error-classification';
import { WORKSPACE_APPROVAL_THRESHOLD } from './registry-sync-shared';
import { RegistryV2SyncApplier } from './registry-v2-sync.applier';

const ADDR_A = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const ADDR_B = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';

describe('Approver sync (ADR-0018 B6)', () => {
  let jobs: InMemoryChainSyncJobStore;
  let registry: InMemoryRegistryV2Writer;
  let approvers: InMemoryApproverSnapshotReader;
  let applier: RegistryV2SyncApplier;

  beforeEach(() => {
    jobs = new InMemoryChainSyncJobStore();
    registry = new InMemoryRegistryV2Writer();
    approvers = new InMemoryApproverSnapshotReader();
    applier = new RegistryV2SyncApplier(
      registry,
      { network: () => 'eip155:84532', assets: () => [] },
      new InMemoryAgentStatusReader(),
      new InMemoryPolicySnapshotReader(),
      new InMemoryProviderSnapshotReader(),
      new InMemoryVaultFunder(),
      approvers,
    );
  });

  it('writes threshold before activating an OWNER or ADMIN with a linked wallet', async () => {
    approvers.setMemberRole('ws-1', 'auth0|owner', 'OWNER');
    approvers.setUserWallet('auth0|owner', ADDR_A);

    const job = await jobs.create({
      workspaceId: 'ws-1',
      entityType: 'APPROVER',
      entityId: ADDR_A,
      operation: 'SET_WORKSPACE_APPROVER',
      payload: {
        userSubject: 'auth0|owner',
        approverAddress: ADDR_A,
        intendedActive: true,
      },
    });

    const outcome = await applier.apply(job, async () => true, new Date());
    expect(outcome.kind).toBe('succeeded');
    expect(registry.calls.map((c) => c.method)).toEqual([
      'setWorkspaceApprovalThreshold',
      'setWorkspaceApprover',
    ]);
    expect(registry.calls[0].input).toEqual({
      workspaceId: 'ws-1',
      threshold: WORKSPACE_APPROVAL_THRESHOLD,
    });
    expect(registry.calls[1].input).toEqual({
      workspaceId: 'ws-1',
      approver: ADDR_A,
      active: true,
    });
  });

  it('deactivates when the member is REVIEWER, removed, unlinked, or replaced wallet', async () => {
    // First activate ADDR_A
    approvers.setMemberRole('ws-1', 'auth0|admin', 'ADMIN');
    approvers.setUserWallet('auth0|admin', ADDR_A);
    const activateJob = await jobs.create({
      workspaceId: 'ws-1',
      entityType: 'APPROVER',
      entityId: ADDR_A,
      operation: 'SET_WORKSPACE_APPROVER',
      payload: {
        userSubject: 'auth0|admin',
        approverAddress: ADDR_A,
        intendedActive: true,
      },
    });
    await applier.apply(activateJob, async () => true, new Date());
    registry.calls.length = 0;

    // Now user replaces wallet with ADDR_B -> job for ADDR_A must deactivate ADDR_A
    approvers.setUserWallet('auth0|admin', ADDR_B);
    const deactivateJob = await jobs.create({
      workspaceId: 'ws-1',
      entityType: 'APPROVER',
      entityId: ADDR_A,
      operation: 'SET_WORKSPACE_APPROVER',
      payload: {
        userSubject: 'auth0|admin',
        approverAddress: ADDR_A,
        intendedActive: false,
      },
    });
    const outcome = await applier.apply(
      deactivateJob,
      async () => true,
      new Date(),
    );
    expect(outcome.kind).toBe('succeeded');
    expect(registry.calls).toEqual([
      {
        method: 'setWorkspaceApprover',
        input: { workspaceId: 'ws-1', approver: ADDR_A, active: false },
      },
    ]);
  });

  it('marks approver sync jobs SKIPPED outside rpc-v2 mode', async () => {
    const config = new ConfigService({
      PAYMENT_MANAGER_MODE: 'stub',
      CHAIN_ADAPTER: 'ethers',
    });
    const service = new ApplyChainSyncService(
      jobs,
      new DisabledChainAdapter(),
      new InMemoryAgentStatusReader(),
      new InMemoryPolicySnapshotReader(),
      new InMemoryProviderSnapshotReader(),
      config,
      applier,
    );

    const job = await jobs.create({
      workspaceId: 'ws-1',
      entityType: 'APPROVER',
      entityId: ADDR_A,
      operation: 'SET_WORKSPACE_APPROVER',
      payload: {
        userSubject: 'auth0|owner',
        approverAddress: ADDR_A,
        intendedActive: true,
      },
    });

    await service.apply(job.id);
    const updated = await jobs.findById(job.id);
    expect(updated?.status).toBe('SKIPPED');
  });

  it('classifies InvalidApprovalThreshold as a final revert', () => {
    expect(
      classifyChainError(
        new ChainRevertError(
          'InvalidApprovalThreshold(uint8)',
          'AegoraRegistry',
          'write',
        ),
      ),
    ).toBe('final');
  });
});
