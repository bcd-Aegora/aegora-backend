import { Inject, Injectable, Optional } from '@nestjs/common';
import {
  WorkspacePermissions,
  roleAllows,
} from '../../identity/workspace-permissions';
import {
  CLOSED_ASSET_LIMITS,
  onChainAssetLimits,
} from '../../policies/domain/onchain-asset-limits';
import {
  AGENT_STATUS_READER,
  type AgentStatusReader,
} from '../ports/agent-status.reader';
import {
  APPROVER_SNAPSHOT_READER,
  type ApproverSnapshotReader,
} from '../ports/approver-snapshot.reader';
import type { ChainSyncStoredJob } from '../ports/chain-sync-job.store';
import {
  ONCHAIN_ASSET_CATALOG,
  type OnChainAssetCatalog,
} from '../ports/onchain-asset-catalog.port';
import {
  POLICY_SNAPSHOT_READER,
  type PolicySnapshot,
  type PolicySnapshotReader,
} from '../ports/policy-snapshot.reader';
import {
  PROVIDER_SNAPSHOT_READER,
  type ProviderSnapshotReader,
} from '../ports/provider-snapshot.reader';
import {
  REGISTRY_V2_WRITER,
  type RegistryV2Writer,
} from '../ports/registry-v2-writer.port';
import { VAULT_FUNDER, type VaultFunder } from '../ports/vault-funder.port';
import {
  AGENT_METADATA_HASH,
  PROVIDER_METADATA_HASH,
  WORKSPACE_APPROVAL_THRESHOLD,
  desiredProviderStatus,
} from './registry-sync-shared';

/**
 * What applying one job achieved:
 * - `succeeded`: the Registry matches Postgres for this job;
 * - `failed`: the data cannot be written as it stands (retrying will not help);
 * - `released`: a newer job superseded this one mid-way, so it stopped.
 * Chain errors are thrown, so the worker retries them.
 */
export type RegistryV2SyncOutcome =
  | { kind: 'succeeded'; txHash: string | null }
  | { kind: 'failed'; reason: string }
  | { kind: 'released' };

type AssetTarget = { address: string; symbols: string[]; allowed: boolean };

/**
 * Applies chain-sync jobs to the Protocol V2 Registry (ADR-0017), selected when
 * PAYMENT_MANAGER_MODE=rpc-v2. Reads the current Postgres state, never the job
 * payload, so a late job cannot write stale values.
 */
@Injectable()
export class RegistryV2SyncApplier {
  constructor(
    @Inject(REGISTRY_V2_WRITER) private readonly registry: RegistryV2Writer,
    @Inject(ONCHAIN_ASSET_CATALOG)
    private readonly assetCatalog: OnChainAssetCatalog,
    @Inject(AGENT_STATUS_READER) private readonly agents: AgentStatusReader,
    @Inject(POLICY_SNAPSHOT_READER)
    private readonly policies: PolicySnapshotReader,
    @Inject(PROVIDER_SNAPSHOT_READER)
    private readonly providers: ProviderSnapshotReader,
    @Inject(VAULT_FUNDER) private readonly funder: VaultFunder,
    @Optional()
    @Inject(APPROVER_SNAPSHOT_READER)
    private readonly approvers?: ApproverSnapshotReader,
  ) {}

  async apply(
    job: ChainSyncStoredJob,
    stillClaimed: () => Promise<boolean>,
    now: Date,
  ): Promise<RegistryV2SyncOutcome> {
    switch (job.operation) {
      case 'REGISTER_AGENT':
        return this.registerAgent(job, stillClaimed);
      case 'SET_AGENT_STATUS':
        return this.setAgentStatus(job, stillClaimed);
      case 'PUBLISH_POLICY':
        return this.publishPolicy(job, stillClaimed, now);
      case 'REGISTER_PROVIDER':
        return this.registerProvider(job, stillClaimed);
      case 'SET_PROVIDER_STATUS':
        return this.setProviderStatus(job, stillClaimed);
      case 'SET_WORKSPACE_APPROVER':
        return this.setWorkspaceApprover(job, stillClaimed);
      case 'SET_APPROVAL_THRESHOLD':
        return this.setApprovalThreshold(job, stillClaimed);
      default:
        return failed(`Unknown operation: ${String(job.operation)}`);
    }
  }

  private async registerAgent(
    job: ChainSyncStoredJob,
    stillClaimed: () => Promise<boolean>,
  ): Promise<RegistryV2SyncOutcome> {
    const status = await this.agents.getStatus(job.entityId);
    if (!status) {
      return failed(`Agent ${job.entityId} not found for Registry register`);
    }
    if (!(await stillClaimed())) return released();
    let txHash = (
      await this.registry.registerAgent({
        workspaceId: job.workspaceId,
        agentId: job.entityId,
        metadataHash: AGENT_METADATA_HASH,
      })
    ).txHash;
    // Registration is ACTIVE on chain. Apply a pause or revoke made before the
    // agent reached the chain, in case its own status job already gave up.
    if (status !== 'ACTIVE') {
      if (!(await stillClaimed())) return released();
      txHash =
        (
          await this.registry.setAgentStatus({
            agentId: job.entityId,
            status,
          })
        ).txHash ?? txHash;
    }
    return succeeded(txHash);
  }

  private async setAgentStatus(
    job: ChainSyncStoredJob,
    stillClaimed: () => Promise<boolean>,
  ): Promise<RegistryV2SyncOutcome> {
    const status = await this.agents.getStatus(job.entityId);
    if (!status) {
      return failed(`Agent ${job.entityId} not found for Registry status sync`);
    }
    if (!(await stillClaimed())) return released();
    const result = await this.registry.setAgentStatus({
      agentId: job.entityId,
      status,
    });
    return succeeded(result.txHash);
  }

  private async publishPolicy(
    job: ChainSyncStoredJob,
    stillClaimed: () => Promise<boolean>,
    now: Date,
  ): Promise<RegistryV2SyncOutcome> {
    // The live ACTIVE policy only: a late job must not anchor a superseded version.
    const policy = await this.policies.getActiveForAgent(job.entityId);
    if (!policy) {
      return failed(
        `No active policy for agent ${job.entityId} for Registry publish`,
      );
    }

    const expiresAt = policy.expiresAt
      ? BigInt(Math.floor(policy.expiresAt.getTime() / 1000))
      : 0n;
    if (
      expiresAt !== 0n &&
      expiresAt <= BigInt(Math.floor(now.getTime() / 1000))
    ) {
      return failed(
        `Policy ${policy.id} (v${policy.version}) expired at ${policy.expiresAt!.toISOString()}; the Registry refuses an expired policy`,
      );
    }

    const network = this.assetCatalog.network();
    const targets = assetTargets(policy, network, this.assetCatalog.assets());
    if (!targets.some((target) => target.allowed)) {
      return failed(
        `Policy ${policy.id} (v${policy.version}) allows no asset with an address on ${network}: check allowedAssets, allowedNetworks and AEGORA_ASSET_ADDRESS_MAP`,
      );
    }

    // Check governance before any write, so a refused asset fails the job
    // with a clear reason instead of a revert half-way through.
    const writable: AssetTarget[] = [];
    for (const target of targets) {
      const onChain = await this.registry.isAssetAllowed({
        asset: target.address,
      });
      if (target.allowed && !onChain) {
        return failed(
          `Asset ${target.symbols.join('/')} (${target.address}) is not allowed on the Registry; governance must allow it before policy ${policy.id} can sync`,
        );
      }
      // A disallowed asset needs no closing: the PaymentManager refuses it.
      if (onChain) writable.push(target);
    }

    const limits = onChainAssetLimits(policy);

    if (!(await stillClaimed())) return released();
    let txHash = (
      await this.registry.anchorPolicy({
        agentId: policy.agentId,
        policyHash: policy.policyHash,
        version: BigInt(policy.version),
        expiresAt,
      })
    ).txHash;

    for (const target of writable) {
      let desired = limits;
      if (!target.allowed) {
        const current = await this.registry.getAgentAssetLimit({
          agentId: policy.agentId,
          asset: target.address,
        });
        // Never configured means the PaymentManager already refuses it.
        if (!current.configured) continue;
        desired = CLOSED_ASSET_LIMITS;
      }
      if (!(await stillClaimed())) return released();
      txHash =
        (
          await this.registry.setAgentAssetLimits({
            agentId: policy.agentId,
            asset: target.address,
            hardLimit: desired.hardLimitBaseUnits,
            autonomousLimit: desired.autonomousLimitBaseUnits,
          })
        ).txHash ?? txHash;
    }

    // Automatic vault funding (testnets, opt-in): daily limit = the policy's
    // daily budget, balance topped up to it. After the limits, so the agent
    // is fully set up on the Registry first.
    if (this.funder.enabled) {
      for (const target of writable.filter((t) => t.allowed)) {
        if (!(await stillClaimed())) return released();
        txHash =
          (
            await this.funder.topUp({
              agentId: policy.agentId,
              asset: target.address,
              dailyBudgetBaseUnits: BigInt(policy.dailyBudgetBaseUnits),
            })
          ).txHash ?? txHash;
      }
    }
    return succeeded(txHash);
  }

  private async registerProvider(
    job: ChainSyncStoredJob,
    stillClaimed: () => Promise<boolean>,
  ): Promise<RegistryV2SyncOutcome> {
    const snapshot = await this.providerSnapshot(job);
    if (!snapshot) {
      return failed(
        `Service ${serviceIdOf(job) || '(missing)'} not found for Registry register`,
      );
    }
    if (!(await stillClaimed())) return released();
    let txHash = (
      await this.registry.registerProvider({
        workspaceId: job.workspaceId,
        providerId: snapshot.providerKey,
        payTo: snapshot.payTo,
        metadataHash: PROVIDER_METADATA_HASH,
      })
    ).txHash;

    const desired = desiredProviderStatus(snapshot);
    if (desired !== 'ACTIVE') {
      if (!(await stillClaimed())) return released();
      txHash =
        (
          await this.registry.setProviderStatus({
            workspaceId: job.workspaceId,
            providerId: snapshot.providerKey,
            status: desired,
          })
        ).txHash ?? txHash;
    }
    return succeeded(txHash);
  }

  private async setProviderStatus(
    job: ChainSyncStoredJob,
    stillClaimed: () => Promise<boolean>,
  ): Promise<RegistryV2SyncOutcome> {
    const snapshot = await this.providerSnapshot(job);
    if (!snapshot) {
      return failed(
        `Service ${serviceIdOf(job) || '(missing)'} not found for Registry status sync`,
      );
    }
    if (!(await stillClaimed())) return released();
    const result = await this.registry.setProviderStatus({
      workspaceId: job.workspaceId,
      providerId: snapshot.providerKey,
      status: desiredProviderStatus(snapshot),
    });
    return succeeded(result.txHash);
  }

  private async setApprovalThreshold(
    job: ChainSyncStoredJob,
    stillClaimed: () => Promise<boolean>,
  ): Promise<RegistryV2SyncOutcome> {
    if (!(await stillClaimed())) return released();
    const result = await this.registry.setWorkspaceApprovalThreshold({
      workspaceId: job.workspaceId,
      threshold: WORKSPACE_APPROVAL_THRESHOLD,
    });
    return succeeded(result.txHash);
  }

  private async setWorkspaceApprover(
    job: ChainSyncStoredJob,
    stillClaimed: () => Promise<boolean>,
  ): Promise<RegistryV2SyncOutcome> {
    if (!this.approvers) {
      return failed('Approver snapshot reader is not configured');
    }
    const userSubject =
      typeof job.payload.userSubject === 'string'
        ? job.payload.userSubject
        : '';
    const approverAddress =
      typeof job.payload.approverAddress === 'string' &&
      job.payload.approverAddress
        ? job.payload.approverAddress
        : job.entityId;
    if (!userSubject || !approverAddress) {
      return failed(
        `Approver sync job ${job.id} is missing userSubject or approverAddress`,
      );
    }

    // Read current DB state, never the payload, so late jobs cannot write stale values.
    const state = await this.approvers.getMemberApproverState(
      job.workspaceId,
      userSubject,
    );
    const shouldBeActive =
      state.role !== null &&
      roleAllows(state.role, WorkspacePermissions.APPROVALS_DECIDE) &&
      state.linkedWalletAddress !== null &&
      state.linkedWalletAddress.toLowerCase() === approverAddress.toLowerCase();

    let txHash: string | null = null;
    if (shouldBeActive) {
      if (!(await stillClaimed())) return released();
      // Write the workspace threshold once before the first approver activation (idempotent on chain).
      txHash =
        (
          await this.registry.setWorkspaceApprovalThreshold({
            workspaceId: job.workspaceId,
            threshold: WORKSPACE_APPROVAL_THRESHOLD,
          })
        ).txHash ?? txHash;
    }

    if (!(await stillClaimed())) return released();
    txHash =
      (
        await this.registry.setWorkspaceApprover({
          workspaceId: job.workspaceId,
          approver: approverAddress,
          active: shouldBeActive,
        })
      ).txHash ?? txHash;

    return succeeded(txHash);
  }

  private async providerSnapshot(job: ChainSyncStoredJob) {
    const serviceId = serviceIdOf(job);
    return serviceId
      ? this.providers.getByServiceId(job.workspaceId, serviceId)
      : null;
  }
}

/**
 * Every asset address on this chain, marked allowed when the policy allows
 * this network and any symbol that maps to the address.
 */
function assetTargets(
  policy: PolicySnapshot,
  network: string,
  catalog: Array<{ symbol: string; address: string }>,
): AssetTarget[] {
  const networkAllowed = policy.allowedNetworks.some(
    (allowed) => allowed.toLowerCase() === network.toLowerCase(),
  );
  const allowedSymbols = new Set(
    policy.allowedAssets.map((asset) => asset.toLowerCase()),
  );
  const byAddress = new Map<string, AssetTarget>();
  for (const { symbol, address } of catalog) {
    const key = address.toLowerCase();
    const target = byAddress.get(key) ?? {
      address,
      symbols: [],
      allowed: false,
    };
    target.symbols.push(symbol);
    target.allowed ||=
      networkAllowed && allowedSymbols.has(symbol.toLowerCase());
    byAddress.set(key, target);
  }
  return [...byAddress.values()];
}

function serviceIdOf(job: ChainSyncStoredJob): string {
  return typeof job.payload.serviceId === 'string' ? job.payload.serviceId : '';
}

function succeeded(txHash: string | null): RegistryV2SyncOutcome {
  return { kind: 'succeeded', txHash };
}

function failed(reason: string): RegistryV2SyncOutcome {
  return { kind: 'failed', reason };
}

function released(): RegistryV2SyncOutcome {
  return { kind: 'released' };
}
