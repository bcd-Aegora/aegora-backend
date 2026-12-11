import { Inject, Injectable } from '@nestjs/common';
import {
  BACKFILL_SOURCE,
  type BackfillSource,
} from '../ports/backfill-source.port';
import {
  CHAIN_SYNC_JOB_STORE,
  type ChainSyncJobStore,
  type ChainSyncStoredJob,
} from '../ports/chain-sync-job.store';
import {
  CHAIN_SYNC_PORT,
  type ChainSyncJobRecord,
  type ChainSyncOperation,
  type ChainSyncPort,
} from '../ports/chain-sync.port';

export type BackfillOptions = {
  /** Only this workspace; all workspaces when omitted. */
  workspaceId?: string;
  /** Count what would be enqueued, and enqueue nothing. */
  dryRun?: boolean;
  /** How long to wait for each phase before giving up. */
  phaseTimeoutMs?: number;
  pollMs?: number;
  /** Progress lines for the operator. */
  log?: (line: string) => void;
  sleep?: (ms: number) => Promise<void>;
};

export type BackfillReport = {
  planned: {
    agents: number;
    services: number;
    policies: number;
    skippedRevoked: number;
  };
  /** Final job status counts per operation. */
  results: Partial<Record<ChainSyncOperation, Record<string, number>>>;
  /** Jobs that did not succeed, with their error. */
  problems: Array<{
    jobId: string;
    operation: ChainSyncOperation;
    entityId: string;
    status: string;
    lastError: string | null;
  }>;
  /** Jobs still queued or running when a phase timed out. */
  unfinished: number;
};

const FINISHED = new Set(['SUCCEEDED', 'FAILED', 'SUPERSEDED', 'SKIPPED']);

/**
 * Brings agents, policies and services created before V2 sync onto the
 * Registry (ADR-0017 §10) by enqueuing ordinary chain-sync jobs, which the
 * running API's worker applies.
 *
 * Two phases, because Registry writes are serialized and a policy or status
 * cannot land before its agent or provider is registered:
 * 1. register every agent and service that is not revoked; wait;
 * 2. for those registered, sync their current status and active policy; wait.
 *
 * Safe to rerun: writes the chain already holds are no-ops.
 * Revoked entities are skipped: settlement refuses them off chain.
 */
@Injectable()
export class ChainSyncBackfill {
  constructor(
    @Inject(BACKFILL_SOURCE) private readonly source: BackfillSource,
    @Inject(CHAIN_SYNC_PORT) private readonly sync: ChainSyncPort,
    @Inject(CHAIN_SYNC_JOB_STORE) private readonly jobs: ChainSyncJobStore,
  ) {}

  async run(options: BackfillOptions = {}): Promise<BackfillReport> {
    const log = options.log ?? (() => {});
    const allAgents = await this.source.agents(options.workspaceId);
    const allServices = await this.source.services(options.workspaceId);
    const policies = await this.source.activePolicies(options.workspaceId);

    const agents = allAgents.filter((a) => a.status !== 'REVOKED');
    const services = allServices.filter((s) => s.status !== 'REVOKED');
    const policyByAgent = new Map(policies.map((p) => [p.agentId, p]));

    const report: BackfillReport = {
      planned: {
        agents: agents.length,
        services: services.length,
        policies: agents.filter((a) => policyByAgent.has(a.id)).length,
        skippedRevoked:
          allAgents.length -
          agents.length +
          allServices.length -
          services.length,
      },
      results: {},
      problems: [],
      unfinished: 0,
    };
    log(
      `Planned: ${report.planned.agents} agents, ${report.planned.services} services, ${report.planned.policies} active policies (${report.planned.skippedRevoked} revoked skipped)`,
    );
    if (options.dryRun) return report;

    // Phase 1: registrations.
    log('Phase 1: registering agents and services');
    const agentRegistrations = new Map<string, string>();
    for (const agent of agents) {
      const job = await this.sync.enqueueRegisterAgent({
        workspaceId: agent.workspaceId,
        agentId: agent.id,
      });
      agentRegistrations.set(agent.id, job.id);
    }
    const serviceRegistrations = new Map<string, string>();
    for (const service of services) {
      const job = await this.sync.enqueueRegisterProvider({
        workspaceId: service.workspaceId,
        providerKey: service.externalKey,
        serviceId: service.id,
      });
      serviceRegistrations.set(service.id, job.id);
    }
    const phase1 = await this.waitFor(
      [...agentRegistrations.values(), ...serviceRegistrations.values()],
      options,
    );
    this.record(report, phase1);

    // Phase 2: current status and active policy, for what registered.
    log('Phase 2: syncing statuses and active policies');
    const phase2Ids: string[] = [];
    const succeeded = (id: string | undefined) =>
      id !== undefined && phase1.get(id)?.status === 'SUCCEEDED';
    for (const agent of agents) {
      if (!succeeded(agentRegistrations.get(agent.id))) continue;
      // Always: an earlier status job may have been SKIPPED before V2.
      phase2Ids.push(
        id(
          await this.sync.enqueueSetAgentStatus({
            workspaceId: agent.workspaceId,
            agentId: agent.id,
            status: agent.status,
          }),
        ),
      );
      const policy = policyByAgent.get(agent.id);
      if (policy) {
        phase2Ids.push(
          id(
            await this.sync.enqueuePublishPolicy({
              workspaceId: policy.workspaceId,
              agentId: agent.id,
              policyId: policy.id,
            }),
          ),
        );
      }
    }
    for (const service of services) {
      if (!succeeded(serviceRegistrations.get(service.id))) continue;
      phase2Ids.push(
        id(
          await this.sync.enqueueSetProviderStatus({
            workspaceId: service.workspaceId,
            providerKey: service.externalKey,
            serviceId: service.id,
          }),
        ),
      );
    }
    this.record(report, await this.waitFor(phase2Ids, options));
    log(
      `Done: ${report.problems.length} problem(s), ${report.unfinished} unfinished`,
    );
    return report;
  }

  /** Polls until every job has finished or the phase times out. */
  private async waitFor(
    jobIds: string[],
    options: BackfillOptions,
  ): Promise<Map<string, ChainSyncStoredJob>> {
    const sleep =
      options.sleep ??
      ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    const pollMs = options.pollMs ?? 3_000;
    const deadline = Date.now() + (options.phaseTimeoutMs ?? 30 * 60_000);
    const latest = new Map<string, ChainSyncStoredJob>();
    let open = [...jobIds];
    for (;;) {
      const stillOpen: string[] = [];
      for (const jobId of open) {
        const job = await this.jobs.findById(jobId);
        if (job) latest.set(jobId, job);
        if (!job || !FINISHED.has(job.status)) stillOpen.push(jobId);
      }
      open = stillOpen;
      if (open.length === 0 || Date.now() >= deadline) return latest;
      options.log?.(`  waiting for ${open.length} job(s)…`);
      await sleep(pollMs);
    }
  }

  private record(
    report: BackfillReport,
    jobs: Map<string, ChainSyncStoredJob>,
  ): void {
    for (const job of jobs.values()) {
      const counts = (report.results[job.operation] ??= {});
      counts[job.status] = (counts[job.status] ?? 0) + 1;
      if (!FINISHED.has(job.status)) {
        report.unfinished += 1;
      } else if (job.status !== 'SUCCEEDED') {
        report.problems.push({
          jobId: job.id,
          operation: job.operation,
          entityId: job.entityId,
          status: job.status,
          lastError: job.lastError,
        });
      }
    }
  }
}

function id(job: ChainSyncJobRecord): string {
  return job.id;
}
