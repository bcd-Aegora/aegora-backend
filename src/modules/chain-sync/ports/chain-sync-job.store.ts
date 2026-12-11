import type { ChainSyncOperation } from './chain-sync.port';

export const CHAIN_SYNC_JOB_STORE = Symbol('CHAIN_SYNC_JOB_STORE');

export type ChainSyncEntityType = 'AGENT' | 'POLICY' | 'PROVIDER' | 'WORKSPACE';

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

export type ChainSyncJobStore = {
  create(input: CreateChainSyncJobInput): Promise<ChainSyncStoredJob>;
  findById(id: string): Promise<ChainSyncStoredJob | null>;
  claimForProcessing(id: string): Promise<ChainSyncStoredJob | null>;
  markSucceeded(id: string, txHash: string | null): Promise<void>;
  markFailed(id: string, error: string): Promise<void>;
  markSkipped(id: string, detail: string): Promise<void>;
};
