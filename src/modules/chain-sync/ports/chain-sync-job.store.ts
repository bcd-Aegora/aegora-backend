import type { ChainSyncOperation } from './chain-sync.port';

export const CHAIN_SYNC_JOB_STORE = Symbol('CHAIN_SYNC_JOB_STORE');

export type ChainSyncEntityType =
  'AGENT' | 'POLICY' | 'PROVIDER' | 'APPROVER' | 'WORKSPACE';

export type ChainSyncStoredJob = {
  id: string;
  workspaceId: string;
  entityType: ChainSyncEntityType;
  entityId: string;
  operation: ChainSyncOperation;
  payload: Record<string, unknown>;
  status:
    | 'PENDING'
    | 'PROCESSING'
    | 'SUCCEEDED'
    | 'FAILED'
    | 'SUPERSEDED'
    | 'SKIPPED';
  attemptCount: number;
  lastError: string | null;
  txHash: string | null;
  createdAt: Date;
  updatedAt: Date;
};

export type CreateChainSyncJobInput = {
  workspaceId: string;
  entityType: ChainSyncEntityType;
  entityId: string;
  operation: ChainSyncOperation;
  payload?: Record<string, unknown>;
  /** When set, older PENDING/FAILED/PROCESSING jobs with this operation for the entity become SUPERSEDED. */
  supersedeSameOperation?: boolean;
};

export type FindLatestChainSyncJobInput = {
  workspaceId: string;
  entityType: ChainSyncEntityType;
  entityId: string;
  operation: ChainSyncOperation;
  /** Only jobs in these statuses. Default: any status except SUPERSEDED. */
  statuses?: ChainSyncStoredJob['status'][];
};

export type ChainSyncJobStore = {
  create(input: CreateChainSyncJobInput): Promise<ChainSyncStoredJob>;
  findById(id: string): Promise<ChainSyncStoredJob | null>;
  /** The most recently created matching job in the workspace, or null. */
  findLatest(
    input: FindLatestChainSyncJobInput,
  ): Promise<ChainSyncStoredJob | null>;
  claimForProcessing(id: string): Promise<ChainSyncStoredJob | null>;
  markSucceeded(id: string, txHash: string | null): Promise<void>;
  markFailed(id: string, error: string): Promise<void>;
  /** A retryable error with attempts left: back to PENDING, keeping the error. */
  markRetrying(id: string, error: string): Promise<void>;
  markSkipped(id: string, detail: string): Promise<void>;
  /** The chain already holds something newer; nothing left to do. */
  markSuperseded(id: string, detail: string): Promise<void>;
  /** An operator retry: FAILED back to PENDING. False when the job is not FAILED. */
  requeue(id: string): Promise<boolean>;
  /** Marks a PENDING job as just dispatched, so the sweeper waits again before resending it. */
  touchPending(id: string): Promise<void>;
  /** PENDING jobs not touched since `before`, oldest first (lost dispatches). */
  findStalePending(before: Date, limit: number): Promise<ChainSyncStoredJob[]>;
  /**
   * A workspace's jobs that need a person: every FAILED job, and PENDING or
   * PROCESSING jobs not touched since `staleBefore`. Newest first.
   */
  listNeedingAttention(input: {
    workspaceId: string;
    staleBefore: Date;
    limit: number;
  }): Promise<ChainSyncStoredJob[]>;
};
