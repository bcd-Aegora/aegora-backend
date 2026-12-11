import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { id as keccakId } from 'ethers';
import {
  CHAIN_PORT,
  type ChainPort,
  type ManagedEntityStatus,
} from '../../../infrastructure/blockchain/chain.port';
import { ChainDisabledError } from '../../../infrastructure/blockchain/chain.errors';
import {
  AGENT_STATUS_READER,
  type AgentStatusReader,
} from '../ports/agent-status.reader';
import {
  CHAIN_SYNC_JOB_STORE,
  type ChainSyncJobStore,
} from '../ports/chain-sync-job.store';
import {
  POLICY_SNAPSHOT_READER,
  type PolicySnapshotReader,
} from '../ports/policy-snapshot.reader';
import {
  PROVIDER_SNAPSHOT_READER,
  type ProviderSnapshotReader,
} from '../ports/provider-snapshot.reader';
import {
  WORKSPACE_APPROVER_CHAIN_PORT,
  type WorkspaceApproverChainPort,
} from '../ports/workspace-approver-chain.port';
import {
  WORKSPACE_APPROVER_SNAPSHOT_READER,
  type WorkspaceApproverSnapshotReader,
} from '../ports/workspace-approver-snapshot.reader';

const AGENT_METADATA_HASH = keccakId('aegora:agent-lifecycle');
const PROVIDER_METADATA_HASH = keccakId('aegora:provider-lifecycle');

/** Fallback when no active policy exists yet (REGISTER_AGENT before first publish). */
const DEFAULT_REGISTER_HARD_LIMIT = 0n;

@Injectable()
export class ApplyChainSyncService {
  private readonly logger = new Logger(ApplyChainSyncService.name);

  constructor(
    @Inject(CHAIN_SYNC_JOB_STORE) private readonly jobs: ChainSyncJobStore,
    @Inject(CHAIN_PORT) private readonly chain: ChainPort,
    @Inject(AGENT_STATUS_READER) private readonly agents: AgentStatusReader,
    @Inject(POLICY_SNAPSHOT_READER)
    private readonly policies: PolicySnapshotReader,
    @Inject(PROVIDER_SNAPSHOT_READER)
    private readonly providers: ProviderSnapshotReader,
    @Inject(WORKSPACE_APPROVER_SNAPSHOT_READER)
    private readonly approverSnapshots: WorkspaceApproverSnapshotReader,
    @Inject(WORKSPACE_APPROVER_CHAIN_PORT)
    private readonly approverChain: WorkspaceApproverChainPort,
    private readonly config: ConfigService,
  ) {}

  async apply(syncJobId: string): Promise<void> {
    const job = await this.jobs.claimForProcessing(syncJobId);
    if (!job) {
      return;
    }

    // CHAIN_ADAPTER gates the V1 Registry writes only. Approver writes target the V2
    // Registry and decide for themselves (rpc-v2 or skip), so they must not be skipped here.
    const adapter = this.config.get<string>('CHAIN_ADAPTER') ?? 'disabled';
    if (adapter === 'disabled' && job.operation !== 'SET_WORKSPACE_APPROVERS') {
      await this.jobs.markSkipped(
        job.id,
        'CHAIN_ADAPTER=disabled; Registry write not required',
      );
      return;
    }

    try {
      if (!(await this.stillClaimed(job.id))) {
        return;
      }

      switch (job.operation) {
        case 'REGISTER_AGENT':
          await this.applyRegisterAgent(job.id, job.entityId);
          return;
        case 'SET_AGENT_STATUS':
          await this.applySetAgentStatus(job.id, job.entityId);
          return;
        case 'PUBLISH_POLICY':
          await this.applyPublishPolicy(job.id, job.entityId);
          return;
        case 'REGISTER_PROVIDER':
          await this.applyRegisterProvider(
            job.id,
            job.workspaceId,
            job.payload,
          );
          return;
        case 'SET_PROVIDER_STATUS':
          await this.applySetProviderStatus(
            job.id,
            job.workspaceId,
            job.payload,
          );
          return;
        case 'SET_WORKSPACE_APPROVERS':
          await this.applyWorkspaceApprovers(job.id, job.workspaceId);
          return;
        default:
          await this.jobs.markFailed(
            job.id,
            `Unknown operation: ${String(job.operation)}`,
          );
      }
    } catch (error) {
      if (error instanceof ChainDisabledError) {
        await this.jobs.markSkipped(job.id, error.message);
        return;
      }
      const message =
        error instanceof Error ? error.message : 'Unknown chain sync failure';
      this.logger.warn(`Chain sync ${job.id} failed: ${message}`);
      await this.jobs.markFailed(job.id, message);
      throw error;
    }
  }

  private async applyRegisterAgent(
    jobId: string,
    agentId: string,
  ): Promise<void> {
    const active = await this.policies.getActiveForAgent(agentId);
    const hardLimit = active
      ? BigInt(active.perTransactionMaxBaseUnits)
      : DEFAULT_REGISTER_HARD_LIMIT;
    if (!(await this.stillClaimed(jobId))) {
      return;
    }
    const result = await this.chain.registerAgent(
      agentId,
      hardLimit,
      AGENT_METADATA_HASH,
    );
    await this.jobs.markSucceeded(jobId, result.txHash);
  }

  private async applySetAgentStatus(
    jobId: string,
    agentId: string,
  ): Promise<void> {
    const status = await this.agents.getStatus(agentId);
    if (!status) {
      await this.jobs.markFailed(
        jobId,
        `Agent ${agentId} not found for Registry status sync`,
      );
      return;
    }
    if (!(await this.stillClaimed(jobId))) {
      return;
    }
    const result = await this.chain.setAgentStatus(agentId, status);
    await this.jobs.markSucceeded(jobId, result.txHash);
  }

  private async applyPublishPolicy(
    jobId: string,
    agentId: string,
  ): Promise<void> {
    // Live ACTIVE policy only — a late PROCESSING job must not re-anchor a
    // superseded version after a newer publish already ran (same pattern as
    // SET_AGENT_STATUS reading current Postgres status).
    const policy = await this.policies.getActiveForAgent(agentId);
    if (!policy) {
      await this.jobs.markFailed(
        jobId,
        `No active policy for agent ${agentId} for Registry publish`,
      );
      return;
    }
    if (!(await this.stillClaimed(jobId))) {
      return;
    }

    const hardLimit = BigInt(policy.perTransactionMaxBaseUnits);
    let lastTx: string | null = null;
    lastTx = (await this.chain.setAgentHardLimit(policy.agentId, hardLimit))
      .txHash;
    if (!(await this.stillClaimed(jobId))) {
      return;
    }
    lastTx = (
      await this.chain.anchorPolicy(
        policy.agentId,
        policy.policyHash,
        BigInt(policy.version),
      )
    ).txHash;
    if (policy.expiresAt) {
      if (!(await this.stillClaimed(jobId))) {
        return;
      }
      const expiresAt = BigInt(Math.floor(policy.expiresAt.getTime() / 1000));
      lastTx = (await this.chain.setPolicyExpiry(policy.agentId, expiresAt))
        .txHash;
    }
    await this.jobs.markSucceeded(jobId, lastTx);
  }

  private async applyRegisterProvider(
    jobId: string,
    workspaceId: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    const serviceId =
      typeof payload.serviceId === 'string' ? payload.serviceId : '';
    const snapshot = serviceId
      ? await this.providers.getByServiceId(workspaceId, serviceId)
      : null;
    if (!snapshot) {
      await this.jobs.markFailed(
        jobId,
        `Service ${serviceId || '(missing)'} not found for Registry register`,
      );
      return;
    }
    if (!(await this.stillClaimed(jobId))) {
      return;
    }

    let lastTx = (
      await this.chain.registerProvider(
        snapshot.providerKey,
        snapshot.payTo,
        PROVIDER_METADATA_HASH,
      )
    ).txHash;

    const desired = desiredProviderStatus(snapshot);
    if (desired !== 'ACTIVE') {
      if (!(await this.stillClaimed(jobId))) {
        return;
      }
      lastTx = (
        await this.chain.setProviderStatus(snapshot.providerKey, desired)
      ).txHash;
    }
    await this.jobs.markSucceeded(jobId, lastTx);
  }

  private async applySetProviderStatus(
    jobId: string,
    workspaceId: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    const serviceId =
      typeof payload.serviceId === 'string' ? payload.serviceId : '';
    const snapshot = serviceId
      ? await this.providers.getByServiceId(workspaceId, serviceId)
      : null;
    if (!snapshot) {
      await this.jobs.markFailed(
        jobId,
        `Service ${serviceId || '(missing)'} not found for Registry status sync`,
      );
      return;
    }
    if (!(await this.stillClaimed(jobId))) {
      return;
    }
    const result = await this.chain.setProviderStatus(
      snapshot.providerKey,
      desiredProviderStatus(snapshot),
    );
    await this.jobs.markSucceeded(jobId, result.txHash);
  }

  /**
   * Reconciles the on-chain approver set to Postgres. Order matters: activate new approvers,
   * then set the threshold, then deactivate removed ones. Activating first means the on-chain
   * approver count never drops below the threshold mid-run. Every write is idempotent (the
   * adapter reads current state first), so a BullMQ retry is safe.
   */
  private async applyWorkspaceApprovers(
    jobId: string,
    workspaceId: string,
  ): Promise<void> {
    const snapshot = await this.approverSnapshots.getSnapshot(workspaceId);
    let lastTx: string | null = null;

    for (const approver of snapshot.approvers.filter((a) => a.active)) {
      if (!(await this.stillClaimed(jobId))) {
        return;
      }
      const result = await this.approverChain.setApprover({
        workspaceId,
        approver: approver.address,
        active: true,
      });
      lastTx = result.txHash ?? lastTx;
    }

    if (snapshot.threshold !== null) {
      if (!(await this.stillClaimed(jobId))) {
        return;
      }
      const result = await this.approverChain.setThreshold({
        workspaceId,
        threshold: snapshot.threshold,
      });
      lastTx = result.txHash ?? lastTx;
    }

    for (const approver of snapshot.approvers.filter((a) => !a.active)) {
      if (!(await this.stillClaimed(jobId))) {
        return;
      }
      const result = await this.approverChain.setApprover({
        workspaceId,
        approver: approver.address,
        active: false,
      });
      lastTx = result.txHash ?? lastTx;
    }

    await this.jobs.markSucceeded(jobId, lastTx);
  }

  private async stillClaimed(syncJobId: string): Promise<boolean> {
    const current = await this.jobs.findById(syncJobId);
    return current?.status === 'PROCESSING';
  }
}

function desiredProviderStatus(snapshot: {
  serviceStatus: string;
  providerStatus: string;
  providerVerified: boolean;
}): ManagedEntityStatus {
  if (
    snapshot.providerStatus === 'REVOKED' ||
    snapshot.serviceStatus === 'REVOKED'
  ) {
    return 'REVOKED';
  }
  if (
    snapshot.serviceStatus === 'ACTIVE' &&
    snapshot.providerStatus === 'ACTIVE' &&
    snapshot.providerVerified
  ) {
    return 'ACTIVE';
  }
  return 'PAUSED';
}
