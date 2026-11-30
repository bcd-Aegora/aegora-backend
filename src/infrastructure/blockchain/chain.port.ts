export const CHAIN_PORT = Symbol('CHAIN_PORT');

export type EntityStatus = 'NONE' | 'ACTIVE' | 'PAUSED' | 'REVOKED';
export type ManagedEntityStatus = Exclude<EntityStatus, 'NONE'>;

export type AuthorizationView = {
  status: number;
  agentId: string;
  providerId: string;
  payTo: string;
  asset: string;
  amountBaseUnits: bigint;
  policyHash: string;
  policyVersion: bigint;
  approvalRef: string;
  expiresAt: bigint;
  chainId: bigint;
  consumedAt: bigint;
};

export type ChainWriteResult = {
  txHash: string | null;
  blockNumber: number;
  alreadyDone: boolean;
};

export type SettlementTarget = {
  chainId: number;
  /** The only token the PaymentManager and SpendVault accept. */
  asset: string;
};

export type ReceiptView = {
  receiptHash: string;
  anchoredAt: bigint;
  anchoredBy: string;
};

export type ChainPort = {
  registerAgent(
    agentId: string,
    hardLimitBaseUnits: bigint,
    metadataHash: string,
  ): Promise<ChainWriteResult>;
  setAgentStatus(
    agentId: string,
    status: ManagedEntityStatus,
  ): Promise<ChainWriteResult>;
  setAgentHardLimit(
    agentId: string,
    hardLimitBaseUnits: bigint,
  ): Promise<ChainWriteResult>;
  registerProvider(
    providerId: string,
    payTo: string,
    metadataHash: string,
  ): Promise<ChainWriteResult>;
  setProviderStatus(
    providerId: string,
    status: ManagedEntityStatus,
  ): Promise<ChainWriteResult>;
  setProviderPayTo(
    providerId: string,
    payTo: string,
  ): Promise<ChainWriteResult>;
  anchorPolicy(
    agentId: string,
    policyHash: string,
    policyVersion: bigint,
  ): Promise<ChainWriteResult>;
  revokePolicy(agentId: string): Promise<ChainWriteResult>;
  setPolicyExpiry(
    agentId: string,
    expiresAt: bigint,
  ): Promise<ChainWriteResult>;
  isPolicyActive(agentId: string): Promise<boolean>;
  getSettlementTarget(): Promise<SettlementTarget>;
  /** Timestamp of the latest block, in seconds: the clock contracts expire by. */
  getBlockTimestamp(): Promise<bigint>;
  authorizePayment(input: {
    paymentId: string;
    agentId: string;
    providerId: string;
    payTo: string;
    amountBaseUnits: bigint;
    policyHash: string;
    policyVersion: bigint;
    approvalRef: string;
    expiresAt: bigint;
  }): Promise<ChainWriteResult>;
  executePayment(
    paymentId: string,
    agentId: string,
    payTo: string,
    amountBaseUnits: bigint,
  ): Promise<ChainWriteResult>;
  anchorEvidence(evidenceHash: string): Promise<ChainWriteResult>;
  anchorReceipt(
    receiptKey: string,
    receiptHash: string,
  ): Promise<ChainWriteResult>;
  receiptExists(receiptKey: string): Promise<boolean>;
  getReceipt(receiptKey: string): Promise<ReceiptView>;
  getAuthorization(paymentId: string): Promise<AuthorizationView>;
  isReadyForSettlement(
    paymentId: string,
    agentId: string,
    payTo: string,
    amountBaseUnits: bigint,
  ): Promise<boolean>;
  getVaultBalance(agentId: string): Promise<bigint>;
  getSpentToday(agentId: string): Promise<bigint>;
  hasEvidence(evidenceHash: string): Promise<boolean>;
  // The Vault write method requires PAUSER_ROLE; the backend must never hold a pauser key.
  isVaultAgentRevoked(agentId: string): Promise<boolean>;
};
