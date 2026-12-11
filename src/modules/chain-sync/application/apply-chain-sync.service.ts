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
  REGISTRY_WRITE_LOCK,
  type RegistryWriteLock,
} from '../ports/registry-write-lock';

const AGENT_METADATA_HASH = keccakId('aegora:agent-lifecycle');
const PROVIDER_METADATA_HASH = keccakId('aegora:provider-lifecycle');

/** Fallback when no active policy exists yet (REGISTER_AGENT before first publish). */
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
    @Inject(REGISTRY_WRITE_LOCK)
    private readonly registryWriteLock: RegistryWriteLock,
    private readonly config: ConfigService,
  ) {}

  async apply(syncJobId: string): Promise<void> {
    const job = await this.jobs.claimForProcessing(syncJobId);
    if (!job) {
      return;
    }

    const adapter = this.config.get<string>('CHAIN_ADAPTER') ?? 'disabled';
    if (adapter === 'disabled') {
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
          await this.applyRegisterAgent(job.id, job.workspaceId, job.entityId);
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
    workspaceId: string,
    agentId: string,
  ): Promise<void> {
    if (!(await this.stillClaimed(jobId))) {
      return;
    }
    const result = await this.chain.registerAgent(
      workspaceId,
      agentId,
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
    await this.registryWriteLock.runExclusive(agentId, () =>
      this.applyPublishPolicyExclusive(jobId, agentId),
    );
  }

  private async applyPublishPolicyExclusive(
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

    const target = await this.chain.getSettlementTarget();
    const hardLimit = BigInt(policy.perTransactionMaxBaseUnits);
    const autonomousLimit = BigInt(policy.approvalThresholdBaseUnits);
    let lastTx: string | null = null;
    lastTx = (
      await this.chain.setAgentAssetLimits(
        policy.agentId,
        target.asset,
        hardLimit,
        autonomousLimit,
      )
    ).txHash;
    if (!(await this.stillClaimed(jobId))) {
      return;
    }
    lastTx = (
      await this.chain.anchorPolicy(
        policy.agentId,
        policy.policyHash,
        BigInt(policy.version),
        policy.expiresAt
          ? BigInt(Math.floor(policy.expiresAt.getTime() / 1000))
          : 0n,
      )
    ).txHash;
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
        workspaceId,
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
        await this.chain.setProviderStatus(
          workspaceId,
          snapshot.providerKey,
          desired,
        )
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
      workspaceId,
      snapshot.providerKey,
      desiredProviderStatus(snapshot),
    );
    await this.jobs.markSucceeded(jobId, result.txHash);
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
