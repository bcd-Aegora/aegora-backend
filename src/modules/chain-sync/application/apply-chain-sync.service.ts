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
        const raw = job.payload.status;
        const status =
          typeof raw === 'string' ? (raw as ManagedEntityStatus) : null;
        if (
          status !== 'ACTIVE' &&
          status !== 'PAUSED' &&
          status !== 'REVOKED'
        ) {
          await this.jobs.markFailed(
            job.id,
            `Invalid agent status in payload: ${JSON.stringify(raw)}`,
          );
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
}
