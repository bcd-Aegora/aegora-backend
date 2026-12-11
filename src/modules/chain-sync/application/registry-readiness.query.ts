import { Inject, Injectable } from '@nestjs/common';
import {
  CHAIN_SYNC_JOB_STORE,
  type ChainSyncEntityType,
  type ChainSyncJobStore,
  type ChainSyncStoredJob,
} from '../ports/chain-sync-job.store';
import type { ChainSyncOperation } from '../ports/chain-sync.port';
import {
  POLICY_SNAPSHOT_READER,
  type PolicySnapshotReader,
} from '../ports/policy-snapshot.reader';

/**
 * Whether the V2 Registry already holds what a payment needs (ADR-0017 §7):
 * - READY: every required sync job has succeeded;
 * - PENDING: a job is still queued or running; retrying shortly is correct;
 * - FAILED: a job failed, or the entity was never synced; someone must act.
 */
export type RegistryReadiness =
  | { state: 'READY' }
  | { state: 'PENDING'; detail: string }
  | { state: 'FAILED'; detail: string };

export type RegistryReadinessInput = {
  workspaceId: string;
  agentId: string;
  /** Settlement provider key (= service externalKey). */
  providerKey: string;
  policyVersion: number;
};

type Subject = {
  label: string;
  entityType: ChainSyncEntityType;
  entityId: string;
};

const BACKFILL_HINT = 'run `npm run chain:v2-backfill`';

/**
 * Reads chain-sync job state only; it never calls the chain. The contracts
 * still check everything on authorize, so a wrong READY gives a less clear
 * error, never an unsafe payment.
 */
@Injectable()
export class RegistryReadinessQuery {
  constructor(
    @Inject(CHAIN_SYNC_JOB_STORE) private readonly jobs: ChainSyncJobStore,
    @Inject(POLICY_SNAPSHOT_READER)
    private readonly policies: PolicySnapshotReader,
  ) {}

  async check(input: RegistryReadinessInput): Promise<RegistryReadiness> {
    const agent: Subject = {
      label: `Agent ${input.agentId}`,
      entityType: 'AGENT',
      entityId: input.agentId,
    };
    const provider: Subject = {
      label: `Provider ${input.providerKey}`,
      entityType: 'PROVIDER',
      entityId: input.providerKey,
    };

    const checks: Array<() => Promise<RegistryReadiness>> = [
      () => this.registered(input.workspaceId, agent, 'REGISTER_AGENT'),
      () => this.latestApplied(input.workspaceId, agent, 'SET_AGENT_STATUS'),
      () => this.policyAnchored(input),
      () => this.registered(input.workspaceId, provider, 'REGISTER_PROVIDER'),
      () =>
        this.latestApplied(input.workspaceId, provider, 'SET_PROVIDER_STATUS'),
    ];
    for (const check of checks) {
      const result = await check();
      if (result.state !== 'READY') return result;
    }
    return { state: 'READY' };
  }

  /** Any successful registration counts; a later rerun (backfill) cannot undo it. */
  private async registered(
    workspaceId: string,
    subject: Subject,
    operation: ChainSyncOperation,
  ): Promise<RegistryReadiness> {
    const query = {
      workspaceId,
      entityType: subject.entityType,
      entityId: subject.entityId,
      operation,
    };
    if (await this.jobs.findLatest({ ...query, statuses: ['SUCCEEDED'] })) {
      return { state: 'READY' };
    }
    const latest = await this.jobs.findLatest(query);
    if (!latest || latest.status === 'SKIPPED') {
      return {
        state: 'FAILED',
        detail: `${subject.label} was never registered on the V2 Registry: ${BACKFILL_HINT}`,
      };
    }
    return fromJob(latest, `${subject.label} registration`);
  }

  /** The latest change must have reached the chain; no change at all is fine. */
  private async latestApplied(
    workspaceId: string,
    subject: Subject,
    operation: ChainSyncOperation,
  ): Promise<RegistryReadiness> {
    const latest = await this.jobs.findLatest({
      workspaceId,
      entityType: subject.entityType,
      entityId: subject.entityId,
      operation,
    });
    if (!latest || latest.status === 'SUCCEEDED') return { state: 'READY' };
    if (latest.status === 'SKIPPED') {
      return {
        state: 'FAILED',
        detail: `${subject.label} status was never synced to the V2 Registry: ${BACKFILL_HINT}`,
      };
    }
    return fromJob(latest, `${subject.label} status change`);
  }

  private async policyAnchored(
    input: RegistryReadinessInput,
  ): Promise<RegistryReadiness> {
    const latest = await this.jobs.findLatest({
      workspaceId: input.workspaceId,
      entityType: 'POLICY',
      entityId: input.agentId,
      operation: 'PUBLISH_POLICY',
    });
    const label = `Policy v${input.policyVersion} for agent ${input.agentId}`;
    if (!latest || latest.status === 'SKIPPED') {
      return {
        state: 'FAILED',
        detail: `${label} was never anchored on the V2 Registry: ${BACKFILL_HINT}`,
      };
    }
    if (latest.status !== 'SUCCEEDED') return fromJob(latest, label);

    // The applier anchors the policy active when it ran, which is at least
    // the version this job was created for.
    const policyId =
      typeof latest.payload.policyId === 'string'
        ? latest.payload.policyId
        : '';
    const synced = policyId ? await this.policies.getById(policyId) : null;
    if (!synced || synced.version < input.policyVersion) {
      return {
        state: 'PENDING',
        detail: `${label} is not on the V2 Registry yet`,
      };
    }
    return { state: 'READY' };
  }
}

function fromJob(job: ChainSyncStoredJob, label: string): RegistryReadiness {
  if (job.status === 'FAILED') {
    return {
      state: 'FAILED',
      detail: `${label} failed to sync to the V2 Registry (job ${job.id}): ${job.lastError ?? 'unknown error'}`,
    };
  }
  return {
    state: 'PENDING',
    detail: `${label} is still syncing to the V2 Registry (job ${job.id})`,
  };
}
