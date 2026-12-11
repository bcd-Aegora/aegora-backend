import type {
  ChainWriteResult,
  ManagedEntityStatus,
} from '../../../infrastructure/blockchain/chain.port';

export const REGISTRY_V2_WRITER = Symbol('REGISTRY_V2_WRITER');

export type RegistryV2AssetLimit = {
  hardLimitBaseUnits: bigint;
  autonomousLimitBaseUnits: bigint;
  configured: boolean;
};

/**
 * The Protocol V2 Registry writes chain-sync needs (ADR-0017), signed by the
 * REGISTRAR_ROLE key. Writes are idempotent: a record already on chain with
 * the same terms returns `alreadyDone` instead of sending.
 */
export type RegistryV2Writer = {
  registerAgent(input: {
    workspaceId: string;
    agentId: string;
    metadataHash: string;
  }): Promise<ChainWriteResult>;
  setAgentStatus(input: {
    agentId: string;
    status: ManagedEntityStatus;
  }): Promise<ChainWriteResult>;
  anchorPolicy(input: {
    agentId: string;
    policyHash: string;
    version: bigint;
    /** Unix seconds; 0 means no expiry. */
    expiresAt: bigint;
  }): Promise<ChainWriteResult>;
  setAgentAssetLimits(input: {
    agentId: string;
    asset: string;
    hardLimit: bigint;
    autonomousLimit: bigint;
  }): Promise<ChainWriteResult>;
  getAgentAssetLimit(input: {
    agentId: string;
    asset: string;
  }): Promise<RegistryV2AssetLimit>;
  isAssetAllowed(input: { asset: string }): Promise<boolean>;
  registerProvider(input: {
    workspaceId: string;
    providerId: string;
    payTo: string;
    metadataHash: string;
  }): Promise<ChainWriteResult>;
  setProviderStatus(input: {
    workspaceId: string;
    providerId: string;
    status: ManagedEntityStatus;
  }): Promise<ChainWriteResult>;
  setWorkspaceApprover(input: {
    workspaceId: string;
    approver: string;
    active: boolean;
  }): Promise<ChainWriteResult>;
  setWorkspaceApprovalThreshold(input: {
    workspaceId: string;
    threshold: number;
  }): Promise<ChainWriteResult>;
};
