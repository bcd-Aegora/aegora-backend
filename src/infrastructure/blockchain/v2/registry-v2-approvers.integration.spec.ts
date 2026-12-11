/**
 * REVIEW approver reconcile against a local Anvil node (Protocol V2 `AegoraRegistry`).
 *
 * Drives the production path end to end: `ApproversService` -> inline chain-sync -> `ApplyChainSyncService`
 * -> `RegistryV2WorkspaceApproverAdapter` -> the deployed registry. Afterwards the chain is read through an
 * independent contract handle and compared with the desired database state.
 *
 * Skipped unless RUN_CHAIN_V2_INTEGRATION=1. Requires the anvil deployment that
 * `aegora-contracts/script/DeployProtocolV2.s.sol` writes to `deployments/anvil-31337.json`:
 *   V2_TEST_REGISTRAR_PRIVATE_KEY   REGISTRAR_ROLE on AegoraRegistry (used as REGISTRY_REGISTRAR_PRIVATE_KEY)
 * Optional: BLOCKCHAIN_RPC_URL (default http://127.0.0.1:8545), CHAIN_ID (default 31337),
 * AEGORA_DEPLOYMENT_MANIFEST_PATH (default ../aegora-contracts/deployments/anvil-31337.json).
 */
import { ConfigService } from '@nestjs/config';
import { Contract, JsonRpcProvider, Wallet, ethers } from 'ethers';
import path from 'node:path';
import { ApproversService } from '../../../modules/approvers/approvers.service';
import { InMemoryWorkspaceApproverRepository } from '../../../modules/approvers/infrastructure/in-memory-workspace-approver.repository';
import { ApplyChainSyncService } from '../../../modules/chain-sync/application/apply-chain-sync.service';
import { InMemoryAgentStatusReader } from '../../../modules/chain-sync/infrastructure/in-memory-agent-status.reader';
import { InMemoryChainSyncJobStore } from '../../../modules/chain-sync/infrastructure/in-memory-chain-sync-job.store';
import { InMemoryPolicySnapshotReader } from '../../../modules/chain-sync/infrastructure/in-memory-policy-snapshot.reader';
import { InMemoryProviderSnapshotReader } from '../../../modules/chain-sync/infrastructure/in-memory-provider-snapshot.reader';
import { InlineChainSyncAdapter } from '../../../modules/chain-sync/infrastructure/inline-chain-sync.adapter';
import { RegistryV2WorkspaceApproverAdapter } from '../../../modules/chain-sync/infrastructure/registry-v2-workspace-approver.adapter';
import type { WorkspaceApproverSnapshotReader } from '../../../modules/chain-sync/ports/workspace-approver-snapshot.reader';
import { ChainConfigError } from '../chain.errors';
import { FakeChainAdapter } from '../fake-chain.adapter';
import { REGISTRY_V2_ABI } from './protocol-v2-abi';
import { createRegistryV2Adapter } from './registry-v2.factory';
import { loadProtocolV2Manifest } from '../v2-manifest';

const enabled = process.env.RUN_CHAIN_V2_INTEGRATION === '1';
const testIf = enabled ? it : it.skip;
const TEST_TIMEOUT_MS = 120_000;

const rpcUrl =
  process.env.BLOCKCHAIN_RPC_URL?.trim() || 'http://127.0.0.1:8545';
const chainId = Number(process.env.CHAIN_ID?.trim() || 31337);
const manifestPath = path.resolve(
  process.cwd(),
  process.env.AEGORA_DEPLOYMENT_MANIFEST_PATH?.trim() ||
    '../aegora-contracts/deployments/anvil-31337.json',
);

function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`RUN_CHAIN_V2_INTEGRATION=1 requires ${name}`);
  }
  return value;
}

describe('Registry REVIEW approvers on anvil', () => {
  testIf(
    'reconciles the approver set and threshold onto AegoraRegistry, matching the database',
    async () => {
      const manifest = loadProtocolV2Manifest(manifestPath);
      const registryAddress = manifest.contracts.AegoraRegistry;
      const workspaceId = `ws_approvers_${Date.now()}`;
      const owner = 'owner-subject';

      // Production wiring for the approver path. V1 (CHAIN_ADAPTER) stays disabled on purpose:
      // proving the V2 reconcile does not depend on it.
      const config = new ConfigService({
        PAYMENT_MANAGER_MODE: 'rpc-v2',
        BLOCKCHAIN_RPC_URL: rpcUrl,
        CHAIN_ID: String(chainId),
        AEGORA_DEPLOYMENT_MANIFEST_PATH: manifestPath,
        AEGORA_V2_DEPLOYMENT_BLOCK: '0',
        REGISTRY_REGISTRAR_PRIVATE_KEY: requireEnv(
          'V2_TEST_REGISTRAR_PRIVATE_KEY',
        ),
        CHAIN_ADAPTER: 'disabled',
      });
      const repository = new InMemoryWorkspaceApproverRepository();
      const store = new InMemoryChainSyncJobStore();
      // The snapshot the job reads is the same desired state the database holds.
      const snapshots: WorkspaceApproverSnapshotReader = {
        getSnapshot: async (id) => {
          const set = await repository.getApproverSet(id);
          return {
            workspaceId: id,
            threshold: set.threshold,
            approvers: repository.allRows(id),
          };
        },
      };
      const applier = new ApplyChainSyncService(
        store,
        new FakeChainAdapter(),
        new InMemoryAgentStatusReader(),
        new InMemoryPolicySnapshotReader(),
        new InMemoryProviderSnapshotReader(),
        snapshots,
        new RegistryV2WorkspaceApproverAdapter(config),
        config,
      );
      const approvers = new ApproversService(
        repository,
        {
          assertMember: async () => undefined,
          assertCan: async () => undefined,
        },
        new InlineChainSyncAdapter(store, applier),
      );

      // Independent read of the chain, not through the adapter under test.
      const registry = new Contract(
        registryAddress,
        REGISTRY_V2_ABI,
        new JsonRpcProvider(rpcUrl),
      );
      const scope = ethers.id(workspaceId);
      const onChain = async (address: string) =>
        Boolean(await registry.isWorkspaceApprover(scope, address));

      const [a, b, c] = [
        Wallet.createRandom().address,
        Wallet.createRandom().address,
        Wallet.createRandom().address,
      ];

      // 1. Admin sets three approvers with a 2-of-3 threshold.
      const first = await approvers.replaceApproverSet({
        workspaceId,
        userSubject: owner,
        approvers: [a, b, c],
        threshold: 2,
      });
      expect(first.chainSyncJob.status).toBe('SUCCEEDED');
      const firstTx = (await store.findById(first.chainSyncJob.id))?.txHash;
      expect(firstTx).toMatch(/^0x[0-9a-fA-F]{64}$/);
      expect(await onChain(a)).toBe(true);
      expect(await onChain(b)).toBe(true);
      expect(await onChain(c)).toBe(true);
      expect(Number(await registry.getWorkspaceApprovalThreshold(scope))).toBe(
        2,
      );

      // 2. Admin removes c and lowers the threshold to 1. c must be revoked on chain.
      const second = await approvers.replaceApproverSet({
        workspaceId,
        userSubject: owner,
        approvers: [a, b],
        threshold: 1,
      });
      expect(second.chainSyncJob.status).toBe('SUCCEEDED');
      expect(await onChain(c)).toBe(false);
      expect(await onChain(a)).toBe(true);
      expect(await onChain(b)).toBe(true);
      expect(Number(await registry.getWorkspaceApprovalThreshold(scope))).toBe(
        1,
      );

      // 3. Replaying the same desired state sends no new transaction.
      const provider = new JsonRpcProvider(rpcUrl);
      const blockBefore = await provider.getBlockNumber();
      await approvers.replaceApproverSet({
        workspaceId,
        userSubject: owner,
        approvers: [a, b],
        threshold: 1,
      });
      expect(await provider.getBlockNumber()).toBe(blockBefore);

      // 4. The chain matches the database for every row, including the deactivated one.
      for (const row of repository.allRows(workspaceId)) {
        expect(await onChain(row.address)).toBe(row.active);
      }
    },
    TEST_TIMEOUT_MS,
  );

  testIf(
    'refuses a registrar signer that does not hold REGISTRAR_ROLE',
    async () => {
      await expect(
        createRegistryV2Adapter({
          rpcUrl,
          expectedChainId: chainId,
          manifestPath,
          signerPrivateKey: Wallet.createRandom().privateKey,
          fromBlock: 0,
        }),
      ).rejects.toThrow(ChainConfigError);
    },
    TEST_TIMEOUT_MS,
  );
});
