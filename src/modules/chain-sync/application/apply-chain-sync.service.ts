import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  CHAIN_PORT,
  type ChainPort,
} from '../../../infrastructure/blockchain/chain.port';
import { ChainDisabledError } from '../../../infrastructure/blockchain/chain.errors';
import {
  AGENT_STATUS_READER,
  type AgentStatusReader,
} from '../ports/agent-status.reader';
import {
  CHAIN_SYNC_JOB_STORE,
  type ChainSyncJobStore,
  type ChainSyncStoredJob,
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
  AGENT_METADATA_HASH,
  PROVIDER_METADATA_HASH,
  desiredProviderStatus,
} from './registry-sync-shared';
import { classifyChainError } from './chain-error-classification';
import { RegistryV2SyncApplier } from './registry-v2-sync.applier';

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
    private readonly config: ConfigService,
    private readonly v2: RegistryV2SyncApplier,
  ) {}

  /**
   * @param options.finalAttempt false while the worker still has retries
   *   left: a chain error then returns the job to PENDING instead of FAILED,
   *   so settlement reports "still syncing" rather than "failed".
   */
  async apply(
    syncJobId: string,
    options: { finalAttempt?: boolean } = {},
  ): Promise<void> {
    const finalAttempt = options.finalAttempt ?? true;
    const job = await this.jobs.claimForProcessing(syncJobId);
    if (!job) {
      return;
    }

    // V2 payments cannot settle without Registry records, so the payment mode
    // selects the V2 Registry (ADR-0017); CHAIN_ADAPTER is V1 only.
    if (this.protocolV2Selected()) {
      await this.applyV2(job, finalAttempt);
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
        case 'SET_WORKSPACE_APPROVER':
        case 'SET_APPROVAL_THRESHOLD':
          await this.jobs.markSkipped(
            job.id,
            'Approver sync is Protocol V2 only; skipped outside rpc-v2',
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
      await this.handleChainError(job, error, finalAttempt);
    }
  }

  /**
   * Final and superseded reverts end the job without retries. Anything else
   * is rethrown so BullMQ retries it; while attempts remain the job reads
   * PENDING (still syncing), and FAILED only after the last one.
   */
  private async handleChainError(
    job: ChainSyncStoredJob,
    error: unknown,
    finalAttempt: boolean,
  ): Promise<void> {
    const message =
      error instanceof Error ? error.message : 'Unknown chain sync failure';
    const kind = classifyChainError(error);
    if (kind === 'superseded') {
      this.logger.log(`Chain sync ${job.id} superseded on chain: ${message}`);
      await this.jobs.markSuperseded(
        job.id,
        `The chain already holds a newer write: ${message}`,
      );
      return;
    }
    if (kind === 'final') {
      await this.failJob(job, message);
      return;
    }
    if (finalAttempt) {
      await this.failJob(job, message);
    } else {
      this.logger.warn(`Chain sync ${job.id} will retry: ${message}`);
      await this.jobs.markRetrying(job.id, message);
    }
    throw error;
  }

  private async failJob(
    job: ChainSyncStoredJob,
    reason: string,
  ): Promise<void> {
    this.logger.error(
      `Chain sync ${job.id} failed (${job.operation} ${job.entityId}): ${reason}`,
    );
    if (isRestriction(job)) {
      // Off chain the restriction already applies, so settlement refuses;
      // the on-chain record is what is out of date.
      this.logger.error(
        `ALERT chain-sync: a restriction did not reach the on-chain Registry (job ${job.id}, ${job.operation} ${job.entityId}). Settlement is still refused off chain. Fix the cause, then POST /v1/chain-sync/jobs/${job.id}/retry`,
      );
    }
    await this.jobs.markFailed(job.id, reason);
  }

  private protocolV2Selected(): boolean {
    return (
      (this.config.get<string>('PAYMENT_MANAGER_MODE') ?? '')
        .trim()
        .toLowerCase() === 'rpc-v2'
    );
  }

  private async applyV2(
    job: ChainSyncStoredJob,
    finalAttempt: boolean,
  ): Promise<void> {
    try {
      const outcome = await this.v2.apply(
        job,
        () => this.stillClaimed(job.id),
        new Date(),
      );
      if (outcome.kind === 'succeeded') {
        await this.jobs.markSucceeded(job.id, outcome.txHash);
      } else if (outcome.kind === 'failed') {
        // Retrying cannot fix the data, so do not rethrow.
        await this.failJob(job, outcome.reason);
      }
    } catch (error) {
      await this.handleChainError(job, error, finalAttempt);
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

  private async stillClaimed(syncJobId: string): Promise<boolean> {
    const current = await this.jobs.findById(syncJobId);
    return current?.status === 'PROCESSING';
  }
}

/** Status changes that restrict payments: pausing or revoking an agent, any provider status change, or deactivating an approver. */
function isRestriction(job: ChainSyncStoredJob): boolean {
  if (job.operation === 'SET_PROVIDER_STATUS') return true;
  if (
    job.operation === 'SET_WORKSPACE_APPROVER' &&
    job.payload.intendedActive === false
  ) {
    return true;
  }
  return (
    job.operation === 'SET_AGENT_STATUS' &&
    (job.payload.status === 'PAUSED' || job.payload.status === 'REVOKED')
  );
}
