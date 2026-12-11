export const CHAIN_PORT = Symbol('CHAIN_PORT');

export type EntityStatus = 'NONE' | 'ACTIVE' | 'PAUSED' | 'REVOKED';
export type ManagedEntityStatus = Exclude<EntityStatus, 'NONE'>;

export type AuthorizationView = {
  status: number;
  workspaceId: string;
  agentId: string;
  providerId: string;
  payTo: string;
  asset: string;
  amountBaseUnits: bigint;
  policyHash: string;
  policyVersion: bigint;
  requestFingerprint: string;
  approvalRef: string;
  hook: string;
  hookDataHash: string;
  expiresAt: bigint;
  chainId: bigint;
  approverCount: number;
  consumedAt: bigint;
};

export type AgentAssetLimit = {
  hardLimitBaseUnits: bigint;
  autonomousLimitBaseUnits: bigint;
  configured: boolean;
};

export type PolicyAnchorView = {
  exists: boolean;
  policyHash: string;
  version: bigint;
  expiresAt: bigint;
  revoked: boolean;
};

export type ChainIdentity = {
  chainId: number;
  registryAddress: string;
  configuredChainId: number;
  configuredRegistryAddress: string;
};

export type PaymentApprovalDomain = {
  chainId: number;
  verifyingContract: string;
};

export type ChainWriteResult = {
  txHash: string | null;
  blockNumber: number;
  alreadyDone: boolean;
};

export type SettlementTarget = {
  chainId: number;
  /** Asset selected for the Backend-controlled settlement flow. */
  asset: string;
};

export type ChainPort = {
  registerAgent(
    workspaceId: string,
    agentId: string,
    metadataHash: string,
  ): Promise<ChainWriteResult>;
  setAgentAssetLimits(
    agentId: string,
    asset: string,
    hardLimitBaseUnits: bigint,
    autonomousLimitBaseUnits: bigint,
  ): Promise<ChainWriteResult>;
  setAgentStatus(
    agentId: string,
    status: ManagedEntityStatus,
  ): Promise<ChainWriteResult>;
  registerProvider(
    workspaceId: string,
    providerId: string,
    payTo: string,
    metadataHash: string,
  ): Promise<ChainWriteResult>;
  setProviderStatus(
    workspaceId: string,
    providerId: string,
    status: ManagedEntityStatus,
  ): Promise<ChainWriteResult>;
  setProviderPayTo(
    workspaceId: string,
    providerId: string,
    payTo: string,
  ): Promise<ChainWriteResult>;
  anchorPolicy(
    agentId: string,
    policyHash: string,
    policyVersion: bigint,
    expiresAt: bigint,
  ): Promise<ChainWriteResult>;
  revokePolicy(agentId: string): Promise<ChainWriteResult>;
  setPolicyExpiry(
    agentId: string,
    expiresAt: bigint,
  ): Promise<ChainWriteResult>;
  isPolicyActive(agentId: string): Promise<boolean>;
  getSettlementTarget(): Promise<SettlementTarget>;
  getRegistryIdentity(): Promise<ChainIdentity>;
  getPolicyAnchor(agentId: string): Promise<PolicyAnchorView>;
  isAssetAllowed(asset: string): Promise<boolean>;
  /** Timestamp of the latest block, in seconds: the clock contracts expire by. */
  getBlockTimestamp(): Promise<bigint>;
  authorizePayment(input: {
    paymentId: string;
    workspaceId: string;
    agentId: string;
    providerId: string;
    payTo: string;
    amountBaseUnits: bigint;
    policyHash: string;
    policyVersion: bigint;
    requestFingerprint: string;
    approvalRef: string;
    expiresAt: bigint;
    requiresApproval: boolean;
    approvers: string[];
    approverSignatures: string[];
  }): Promise<ChainWriteResult>;
  executePayment(
    paymentId: string,
    agentId: string,
    payTo: string,
    amountBaseUnits: bigint,
  ): Promise<ChainWriteResult>;
  getAuthorization(paymentId: string): Promise<AuthorizationView>;
  isReadyForSettlement(
    paymentId: string,
    agentId: string,
    payTo: string,
    amountBaseUnits: bigint,
  ): Promise<boolean>;
  getVaultBalance(agentId: string, asset?: string): Promise<bigint>;
  getSpentToday(agentId: string, asset?: string): Promise<bigint>;
  // The Vault write method requires PAUSER_ROLE; the backend must never hold a pauser key.
  isVaultAgentRevoked(agentId: string): Promise<boolean>;
  getAgentAssetLimit(agentId: string, asset: string): Promise<AgentAssetLimit>;
  getWorkspaceApprovalThreshold(workspaceId: string): Promise<number>;
  isWorkspaceApprover(workspaceId: string, signer: string): Promise<boolean>;
  getPaymentApprovalDomain(): Promise<PaymentApprovalDomain>;
  getDailyLimit(agentId: string, asset?: string): Promise<bigint>;
};
