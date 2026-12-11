import { ConfigService } from '@nestjs/config';
import { ChainRevertError } from '../../../infrastructure/blockchain/chain.errors';
import { FakeChainAdapter } from '../../../infrastructure/blockchain/fake-chain.adapter';
import type {
  PolicyReconciliationRecord,
  PolicyReconciliationStore,
} from '../ports/policy-reconciliation.store';
import { InMemoryPolicySnapshotReader } from '../infrastructure/in-memory-policy-snapshot.reader';
import {
  PolicyStatuses,
  type PolicyRecord,
} from '../../policies/domain/policy';
import type { RegistryWriteLock } from '../ports/registry-write-lock';
import { PolicyReconciliationService } from './policy-reconciliation.service';

const AGENT_ID = 'agent_1';
const WORKSPACE_ID = 'ws_1';
const POLICY_HASH = 'a'.repeat(64);
const TX_HASH = `0x${'1'.repeat(64)}`;
const HARD_LIMIT = '20000000';
const AUTONOMOUS_LIMIT = '2000000';

function activePolicy(): PolicyRecord {
  return {
    id: 'policy_1',
    agentId: AGENT_ID,
    workspaceId: WORKSPACE_ID,
    version: 1,
    status: PolicyStatuses.ACTIVE,
    rules: {
      dailyBudgetBaseUnits: '50000000',
      monthlyBudgetBaseUnits: null,
      perTransactionMaxBaseUnits: HARD_LIMIT,
      approvalThresholdBaseUnits: AUTONOMOUS_LIMIT,
      allowedAssets: ['USDC'],
      allowedNetworks: ['eip155:31337'],
      providerAllowlist: [],
      providerDenylist: [],
      allowedCategories: [],
      velocityLimitPerHour: null,
      activeFrom: null,
      expiresAt: null,
    },
    policyHash: POLICY_HASH,
    supersedesPolicyId: null,
    activeFrom: null,
    expiresAt: null,
    createdBySubject: 'admin-1',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
  };
}

function createStoreMock(): PolicyReconciliationStore {
  const rows = new Map<string, Record<string, unknown>>();
  let sequence = 0;
  return {
    create: jest.fn(async (data) => {
      sequence += 1;
      const row = {
        ...data,
        id: `reconciliation_${sequence}`,
        asset: null,
        chainId: null,
        registryAddress: null,
        anchorExists: null,
        anchorVersion: null,
        anchorPolicyHash: null,
        anchorRevoked: null,
        currentLimitsConfigured: null,
        currentHardLimitBaseUnits: null,
        currentAutonomousLimitBaseUnits: null,
        status: 'PENDING',
        limitsTxHash: null,
        limitsTransactionStatus: 'NOT_STARTED',
        verificationStatus: 'NOT_RUN',
        verifiedAt: null,
        errorDetails: null,
      };
      rows.set(String(row.id), row);
      return row as unknown as PolicyReconciliationRecord;
    }),
    update: jest.fn(async (id, data) => {
      const row = rows.get(id);
      if (!row) throw new Error('Reconciliation record not found');
      Object.assign(row, data);
      return row as unknown as PolicyReconciliationRecord;
    }),
  };
}

describe('PolicyReconciliationService', () => {
  let policy: PolicyRecord;
  let chain: FakeChainAdapter;
  let snapshots: InMemoryPolicySnapshotReader;
  let registryWriteLock: RegistryWriteLock;
  let service: PolicyReconciliationService;

  beforeEach(async () => {
    policy = activePolicy();
    chain = new FakeChainAdapter();
    snapshots = new InMemoryPolicySnapshotReader();
    snapshots.set({
      id: policy.id,
      agentId: policy.agentId,
      workspaceId: policy.workspaceId,
      version: policy.version,
      policyHash: policy.policyHash,
      perTransactionMaxBaseUnits: HARD_LIMIT,
      approvalThresholdBaseUnits: AUTONOMOUS_LIMIT,
      expiresAt: null,
    });
    registryWriteLock = {
      runExclusive: async (_agentId, operation) => operation(),
    };
    await chain.registerAgent(WORKSPACE_ID, AGENT_ID, '0x01');
    await chain.anchorPolicy(AGENT_ID, POLICY_HASH, 1n, 0n);
    service = new PolicyReconciliationService(
      createStoreMock(),
      chain,
      snapshots,
      registryWriteLock,
      {
        get: (key: string) => (key === 'CHAIN_ID' ? '31337' : undefined),
      } as ConfigService,
    );
  });

  const confirmation = () => ({
    policyId: policy.id,
    policyVersion: policy.version,
    policyHash: policy.policyHash,
  });

  it('repairs missing limits when the on-chain policy anchor matches', async () => {
    const originalWrite = chain.setAgentAssetLimits.bind(chain);
    const write = jest
      .spyOn(chain, 'setAgentAssetLimits')
      .mockImplementation(async (...args) => ({
        ...(await originalWrite(...args)),
        txHash: TX_HASH,
      }));
    const anchorWrite = jest.spyOn(chain, 'anchorPolicy');

    const result = await service.reconcile(policy, 'admin-1', confirmation());

    expect(result).toMatchObject({
      status: 'SUCCEEDED',
      limitsTxHash: TX_HASH,
      limitsTransactionStatus: 'CONFIRMED',
      verificationStatus: 'VERIFIED',
      currentLimitsConfigured: true,
      currentHardLimitBaseUnits: HARD_LIMIT,
      currentAutonomousLimitBaseUnits: AUTONOMOUS_LIMIT,
    });

    expect(write).toHaveBeenCalledTimes(1);
    expect(anchorWrite).not.toHaveBeenCalled();
  });

  it('serializes reconciliation by agent', async () => {
    const runExclusive = jest.spyOn(registryWriteLock, 'runExclusive');
    await service.reconcile(policy, 'admin-1', confirmation());

    expect(runExclusive).toHaveBeenCalledWith(AGENT_ID, expect.any(Function));
  });

  it('does not submit a transaction when limits already match', async () => {
    await chain.setAgentAssetLimits(
      AGENT_ID,
      (await chain.getSettlementTarget()).asset,
      BigInt(HARD_LIMIT),
      BigInt(AUTONOMOUS_LIMIT),
    );
    const write = jest.spyOn(chain, 'setAgentAssetLimits');

    const result = await service.reconcile(policy, 'admin-1', confirmation());

    expect(result).toMatchObject({
      status: 'SUCCEEDED',
      limitsTxHash: null,
      limitsTransactionStatus: 'NOT_REQUIRED',
      verificationStatus: 'VERIFIED',
    });
    expect(write).not.toHaveBeenCalled();
  });

  it('blocks an anchor version mismatch without writing limits', async () => {
    await chain.anchorPolicy(AGENT_ID, POLICY_HASH, 2n, 0n);
    const write = jest.spyOn(chain, 'setAgentAssetLimits');

    const result = await service.reconcile(policy, 'admin-1', confirmation());

    expect(result.status).toBe('BLOCKED');
    expect(result.errorDetails).toContain('does not match');
    expect(write).not.toHaveBeenCalled();
  });

  it('blocks a stale active policy before reading or writing limits', async () => {
    snapshots.set({
      id: policy.id,
      agentId: policy.agentId,
      workspaceId: policy.workspaceId,
      version: policy.version + 1,
      policyHash: 'b'.repeat(64),
      perTransactionMaxBaseUnits: '30000000',
      approvalThresholdBaseUnits: '3000000',
      expiresAt: null,
    });
    const write = jest.spyOn(chain, 'setAgentAssetLimits');

    const result = await service.reconcile(policy, 'admin-1', confirmation());

    expect(result.status).toBe('BLOCKED');
    expect(result.errorDetails).toContain('active policy changed');
    expect(write).not.toHaveBeenCalled();
  });

  it('blocks when the active policy snapshot limits differ', async () => {
    snapshots.set({
      id: policy.id,
      agentId: policy.agentId,
      workspaceId: policy.workspaceId,
      version: policy.version,
      policyHash: policy.policyHash,
      perTransactionMaxBaseUnits: '30000000',
      approvalThresholdBaseUnits: AUTONOMOUS_LIMIT,
      expiresAt: null,
    });
    const write = jest.spyOn(chain, 'setAgentAssetLimits');

    const result = await service.reconcile(policy, 'admin-1', confirmation());

    expect(result.status).toBe('BLOCKED');
    expect(result.errorDetails).toContain('active policy changed');
    expect(write).not.toHaveBeenCalled();
  });

  it.each([
    ['wrong chain', { chainId: 1 }],
    [
      'wrong Registry',
      { registryAddress: '0x00000000000000000000000000000000000000b1' },
    ],
  ])('fails closed for %s configuration', async (_label, patch) => {
    const identity = await chain.getRegistryIdentity();
    jest
      .spyOn(chain, 'getRegistryIdentity')
      .mockResolvedValue({ ...identity, ...patch });
    const write = jest.spyOn(chain, 'setAgentAssetLimits');

    const result = await service.reconcile(policy, 'admin-1', confirmation());

    expect(result.status).toBe('BLOCKED');
    expect(write).not.toHaveBeenCalled();
  });

  it('blocks an unsupported settlement asset without writing limits', async () => {
    jest.spyOn(chain, 'isAssetAllowed').mockResolvedValue(false);
    const write = jest.spyOn(chain, 'setAgentAssetLimits');

    const result = await service.reconcile(policy, 'admin-1', confirmation());

    expect(result.status).toBe('BLOCKED');
    expect(result.errorDetails).toContain('not allowlisted');
    expect(write).not.toHaveBeenCalled();
  });

  it('records a reverted limits transaction as failed', async () => {
    jest
      .spyOn(chain, 'setAgentAssetLimits')
      .mockRejectedValue(
        new ChainRevertError(
          'Registry: paused',
          'AegoraRegistry',
          'setAgentAssetLimits',
        ),
      );

    const result = await service.reconcile(policy, 'admin-1', confirmation());

    expect(result).toMatchObject({
      status: 'FAILED',
      limitsTransactionStatus: 'FAILED',
      verificationStatus: 'NOT_RUN',
    });
    expect(result.errorDetails).toContain('Registry: paused');
  });

  it('fails verification if the post-write Registry read differs', async () => {
    const correctRead = {
      configured: false,
      hardLimitBaseUnits: 0n,
      autonomousLimitBaseUnits: 0n,
    };
    const incorrectRead = {
      configured: true,
      hardLimitBaseUnits: 1n,
      autonomousLimitBaseUnits: 1n,
    };
    jest
      .spyOn(chain, 'getAgentAssetLimit')
      .mockResolvedValueOnce(correctRead)
      .mockResolvedValueOnce(correctRead)
      .mockResolvedValueOnce(incorrectRead);
    const originalWrite = chain.setAgentAssetLimits.bind(chain);
    jest
      .spyOn(chain, 'setAgentAssetLimits')
      .mockImplementation(async (...args) => ({
        ...(await originalWrite(...args)),
        txHash: TX_HASH,
      }));

    const result = await service.reconcile(policy, 'admin-1', confirmation());

    expect(result).toMatchObject({
      status: 'FAILED',
      limitsTxHash: TX_HASH,
      limitsTransactionStatus: 'CONFIRMED',
      verificationStatus: 'FAILED',
      currentHardLimitBaseUnits: '1',
      currentAutonomousLimitBaseUnits: '1',
    });
  });
});
