import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { id as keccakId } from 'ethers';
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
} from '../ports/chain-sync-job.store';

const AGENT_METADATA_HASH = keccakId('aegora:agent-lifecycle');

/** Default hard limit until policy publish sync lands (ADR-0011 phase 2). */
const DEFAULT_REGISTER_HARD_LIMIT = 0n;

@Injectable()
export class ApplyChainSyncService {
  private readonly logger = new Logger(ApplyChainSyncService.name);

  constructor(
    @Inject(CHAIN_SYNC_JOB_STORE) private readonly jobs: ChainSyncJobStore,
    @Inject(CHAIN_PORT) private readonly chain: ChainPort,
    @Inject(AGENT_STATUS_READER) private readonly agents: AgentStatusReader,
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
      // A newer lifecycle job may have superseded this row while we held it.
      if (!(await this.stillClaimed(job.id))) {
        return;
      }

      if (job.operation === 'REGISTER_AGENT') {
        const result = await this.chain.registerAgent(
          job.entityId,
          DEFAULT_REGISTER_HARD_LIMIT,
          AGENT_METADATA_HASH,
        );
        await this.jobs.markSucceeded(job.id, result.txHash);
        return;
      }

      if (job.operation === 'SET_AGENT_STATUS') {
        // Always mirror current Postgres status, not the possibly-stale payload,
        // so a superseded in-flight worker cannot re-pause after a resume.
        const status = await this.agents.getStatus(job.entityId);
        if (!status) {
          await this.jobs.markFailed(
            job.id,
            `Agent ${job.entityId} not found for Registry status sync`,
          );
          return;
        }
        if (!(await this.stillClaimed(job.id))) {
          return;
        }
        const result = await this.chain.setAgentStatus(job.entityId, status);
        await this.jobs.markSucceeded(job.id, result.txHash);
        return;
      }

      await this.jobs.markFailed(
        job.id,
        `Unknown operation: ${String(job.operation)}`,
      );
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

  private async stillClaimed(syncJobId: string): Promise<boolean> {
    const current = await this.jobs.findById(syncJobId);
    return current?.status === 'PROCESSING';
  }
}
