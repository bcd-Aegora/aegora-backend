import { Injectable } from '@nestjs/common';
import { ethers } from 'ethers';
import type {
  AgentAssetLimit,
  AuthorizationView,
  ChainIdentity,
  ChainPort,
  ChainWriteResult,
  ManagedEntityStatus,
  PaymentApprovalDomain,
  PolicyAnchorView,
  SettlementTarget,
} from './chain.port';
import {
  toAgentBytes32,
  toPaymentBytes32,
  toProviderBytes32,
  toWorkspaceBytes32,
  normalizePolicyHash,
} from './chain-ids';
import { ChainRevertError } from './chain.errors';

export const FAKE_SETTLEMENT_TARGET: SettlementTarget = {
  chainId: 31337,
  asset: '0x00000000000000000000000000000000000000a5',
};
const FAKE_REGISTRY_ADDRESS = '0x00000000000000000000000000000000000000a7';

@Injectable()
export class FakeChainAdapter implements ChainPort {
  private sequence = 0;
  private agents = new Map<
    string,
    {
      workspaceId: string;
      status: ManagedEntityStatus;
      hardLimit: bigint;
      autonomousLimit: bigint;
      limitsConfigured: boolean;
    }
  >();
  private providers = new Map<
    string,
    { status: ManagedEntityStatus; payTo: string }
  >();
  private policies = new Map<
    string,
    {
      hash: string;
      version: bigint;
      expiresAt: bigint;
      revoked: boolean;
    }
  >();
  private authorizations = new Map<string, AuthorizationView>();
  private vaultBalances = new Map<string, bigint>();
  private spentToday = new Map<string, bigint>();
  private dailyLimits = new Map<string, bigint>();
  private receipts = new Map<string, string>();
  private workspaceThresholds = new Map<string, number>();
  private workspaceApprovers = new Map<string, Set<string>>();

  private tx(): ChainWriteResult {
    this.sequence += 1;
    return {
      txHash: null,
      blockNumber: this.sequence,
      alreadyDone: false,
    };
  }

  async registerAgent(
    workspaceId: string,
    agentId: string,
    _metadataHash: string,
  ): Promise<ChainWriteResult> {
    const id = toAgentBytes32(agentId);
    const current = this.agents.get(id);
    if (current) {
      if (current.status === 'ACTIVE')
        throw new ChainRevertError(
          'Registry: agent exists',
          'AegoraRegistry',
          'registerAgent',
        );
      throw new ChainRevertError(
        'Registry: agent exists',
        'AegoraRegistry',
        'registerAgent',
      );
    }
    this.agents.set(id, {
      workspaceId: toWorkspaceBytes32(workspaceId),
      status: 'ACTIVE',
      hardLimit: 0n,
      autonomousLimit: 0n,
      limitsConfigured: false,
    });
    return this.tx();
  }
  async setAgentStatus(
    agentId: string,
    status: ManagedEntityStatus,
  ): Promise<ChainWriteResult> {
    const id = toAgentBytes32(agentId);
    const current = this.agents.get(id);
    if (!current)
      throw new ChainRevertError(
        'Registry: unknown agent',
        'AegoraRegistry',
        'setAgentStatus',
      );
    if (current.status === 'REVOKED')
      throw new ChainRevertError(
        'Registry: revoked',
        'AegoraRegistry',
        'setAgentStatus',
      );
    current.status = status;
    return this.tx();
  }
  async setAgentAssetLimits(
    agentId: string,
    asset: string,
    hardLimitBaseUnits: bigint,
    autonomousLimitBaseUnits: bigint,
  ): Promise<ChainWriteResult> {
    const id = toAgentBytes32(agentId);
    const current = this.agents.get(id);
    if (!current)
      throw new ChainRevertError(
        'Registry: unknown agent',
        'AegoraRegistry',
        'setAgentAssetLimits',
      );
    if (asset.toLowerCase() !== FAKE_SETTLEMENT_TARGET.asset.toLowerCase()) {
      throw new ChainRevertError(
        'Registry: asset not allowed',
        'AegoraRegistry',
        'setAgentAssetLimits',
      );
    }
    if (autonomousLimitBaseUnits > hardLimitBaseUnits) {
      throw new ChainRevertError(
        'Registry: autonomous above hard limit',
        'AegoraRegistry',
        'setAgentAssetLimits',
      );
    }
    current.hardLimit = hardLimitBaseUnits;
    current.autonomousLimit = autonomousLimitBaseUnits;
    current.limitsConfigured = true;
    return this.tx();
  }
  async registerProvider(
    workspaceId: string,
    providerId: string,
    payTo: string,
    _metadataHash: string,
  ): Promise<ChainWriteResult> {
    const id = scopedProviderId(workspaceId, providerId);
    const current = this.providers.get(id);
    if (current) {
      if (current.payTo.toLowerCase() === payTo.toLowerCase()) {
        return { txHash: null, blockNumber: this.sequence, alreadyDone: true };
      }
      throw new ChainRevertError(
        'Registry: provider exists',
        'AegoraRegistry',
        'registerProvider',
      );
    }
    this.providers.set(id, { status: 'ACTIVE', payTo });
    return this.tx();
  }
  async setProviderStatus(
    workspaceId: string,
    providerId: string,
    status: ManagedEntityStatus,
  ): Promise<ChainWriteResult> {
    const id = scopedProviderId(workspaceId, providerId);
    const current = this.providers.get(id);
    if (!current)
      throw new ChainRevertError(
        'Registry: unknown provider',
        'AegoraRegistry',
        'setProviderStatus',
      );
    current.status = status;
    return this.tx();
  }
  async setProviderPayTo(
    workspaceId: string,
    providerId: string,
    payTo: string,
  ): Promise<ChainWriteResult> {
    const id = scopedProviderId(workspaceId, providerId);
    const current = this.providers.get(id);
    if (!current)
      throw new ChainRevertError(
        'Registry: unknown provider',
        'AegoraRegistry',
        'setProviderPayTo',
      );
    current.payTo = payTo;
    return this.tx();
  }
  async anchorPolicy(
    agentId: string,
    policyHash: string,
    version: bigint,
    expiresAt: bigint,
  ): Promise<ChainWriteResult> {
    const id = toAgentBytes32(agentId);
    const current = this.policies.get(id);
    const normalized = normalizePolicyHash(policyHash);
    if (
      current &&
      current.hash === normalized &&
      current.version === version &&
      current.expiresAt === expiresAt &&
      !current.revoked
    ) {
      return { txHash: null, blockNumber: this.sequence, alreadyDone: true };
    }
    if (current && version <= current.version)
      throw new ChainRevertError(
        'Registry: version not increasing',
        'AegoraRegistry',
        'anchorPolicy',
      );
    this.policies.set(id, {
      hash: normalized,
      version,
      expiresAt,
      revoked: false,
    });
    return this.tx();
  }

  async revokePolicy(agentId: string): Promise<ChainWriteResult> {
    const policy = this.policies.get(toAgentBytes32(agentId));
    if (!policy)
      throw new ChainRevertError(
        'Registry: policy not found',
        'AegoraRegistry',
        'revokePolicy',
      );
    if (policy.revoked)
      return { txHash: null, blockNumber: 0, alreadyDone: true };
    policy.revoked = true;
    return this.tx();
  }

  async setPolicyExpiry(
    agentId: string,
    expiresAt: bigint,
  ): Promise<ChainWriteResult> {
    const policy = this.policies.get(toAgentBytes32(agentId));
    if (!policy)
      throw new ChainRevertError(
        'Registry: policy not found',
        'AegoraRegistry',
        'setPolicyExpiry',
      );
    if (policy.revoked)
      throw new ChainRevertError(
        'Registry: policy revoked',
        'AegoraRegistry',
        'setPolicyExpiry',
      );
    const now = BigInt(Math.floor(Date.now() / 1000));
    if (expiresAt < 0n || expiresAt > (1n << 64n) - 1n)
      throw new ChainRevertError(
        'Registry: policy expiry out of range',
        'AegoraRegistry',
        'setPolicyExpiry',
      );
    if (expiresAt !== 0n && expiresAt <= now)
      throw new ChainRevertError(
        'Registry: policy expiry in past',
        'AegoraRegistry',
        'setPolicyExpiry',
      );
    if (policy.expiresAt === expiresAt)
      return { txHash: null, blockNumber: 0, alreadyDone: true };
    policy.expiresAt = expiresAt;
    return this.tx();
  }

  async isPolicyActive(agentId: string): Promise<boolean> {
    const policy = this.policies.get(toAgentBytes32(agentId));
    return (
      !!policy &&
      !policy.revoked &&
      (policy.expiresAt === 0n ||
        policy.expiresAt >= BigInt(Math.floor(Date.now() / 1000)))
    );
  }
  async getPolicyAnchor(agentId: string): Promise<PolicyAnchorView> {
    const policy = this.policies.get(toAgentBytes32(agentId));
    return {
      exists: Boolean(policy),
      policyHash: policy?.hash ?? ethers.ZeroHash,
      version: policy?.version ?? 0n,
      expiresAt: policy?.expiresAt ?? 0n,
      revoked: policy?.revoked ?? false,
    };
  }
  async authorizePayment(input: {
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
  }): Promise<ChainWriteResult> {
    const paymentId = toPaymentBytes32(input.paymentId);
    const workspaceId = toWorkspaceBytes32(input.workspaceId);
    const providerKey = scopedProviderId(input.workspaceId, input.providerId);
    const existing = this.authorizations.get(paymentId);
    if (existing) {
      if (
        existing.status === 1 &&
        existing.workspaceId === workspaceId &&
        existing.agentId === toAgentBytes32(input.agentId) &&
        existing.providerId === toProviderBytes32(input.providerId) &&
        existing.payTo.toLowerCase() === input.payTo.toLowerCase() &&
        existing.asset.toLowerCase() === FAKE_SETTLEMENT_TARGET.asset &&
        existing.amountBaseUnits === input.amountBaseUnits &&
        existing.requestFingerprint === hashBytes32(input.requestFingerprint) &&
        existing.expiresAt === input.expiresAt
      )
        return {
          txHash: null,
          blockNumber: 0,
          alreadyDone: true,
        };
      throw new ChainRevertError(
        'PaymentManager: paymentId used',
        'AegoraPaymentManager',
        'authorizeWithApprovers',
      );
    }
    const agent = this.agents.get(toAgentBytes32(input.agentId));
    if (!agent || agent.status !== 'ACTIVE')
      throw new ChainRevertError(
        'PaymentManager: agent not active',
        'AegoraPaymentManager',
        'authorize',
      );
    if (agent.workspaceId !== workspaceId)
      throw new ChainRevertError(
        'PaymentManager: workspace mismatch',
        'AegoraPaymentManager',
        'authorizeWithApprovers',
      );
    const provider = this.providers.get(providerKey);
    if (!provider || provider.status !== 'ACTIVE')
      throw new ChainRevertError(
        'PaymentManager: provider not active',
        'AegoraPaymentManager',
        'authorizeWithApprovers',
      );
    if (provider.payTo.toLowerCase() !== input.payTo.toLowerCase())
      throw new ChainRevertError(
        'PaymentManager: payTo mismatch registry',
        'AegoraPaymentManager',
        'authorizeWithApprovers',
      );
    if (!agent.limitsConfigured)
      throw new ChainRevertError(
        'PaymentManager: limit not configured',
        'AegoraPaymentManager',
        'authorizeWithApprovers',
      );
    if (input.amountBaseUnits > agent.hardLimit)
      throw new ChainRevertError(
        'PaymentManager: hard limit exceeded',
        'AegoraPaymentManager',
        'authorizeWithApprovers',
      );
    const policy = this.policies.get(toAgentBytes32(input.agentId));
    if (
      !policy ||
      policy.revoked ||
      (policy.expiresAt !== 0n &&
        policy.expiresAt < BigInt(Math.floor(Date.now() / 1000))) ||
      policy.hash !== normalizePolicyHash(input.policyHash) ||
      policy.version !== input.policyVersion
    )
      throw new ChainRevertError(
        'PaymentManager: policy not anchored',
        'AegoraPaymentManager',
        'authorizeWithApprovers',
      );
    const mustVerify =
      input.requiresApproval || input.amountBaseUnits > agent.autonomousLimit;
    const threshold = this.workspaceThresholds.get(workspaceId) ?? 0;
    if (mustVerify) {
      if (threshold === 0 || input.approvers.length < threshold) {
        throw new ChainRevertError(
          `ApprovalsRequired(${threshold},${input.approvers.length})`,
          'AegoraPaymentManager',
          'authorizeWithApprovers',
        );
      }
      if (
        input.approvers.length !== input.approverSignatures.length ||
        input.approvers.some(
          (signer, index) =>
            !this.workspaceApprovers
              .get(workspaceId)
              ?.has(signer.toLowerCase()) ||
            (index > 0 &&
              input.approvers[index - 1].toLowerCase() >= signer.toLowerCase()),
        )
      ) {
        throw new ChainRevertError(
          'PaymentManager: invalid approver signature',
          'AegoraPaymentManager',
          'authorizeWithApprovers',
        );
      }
    } else if (input.approvers.length !== 0) {
      throw new ChainRevertError(
        'UnexpectedApprovals()',
        'AegoraPaymentManager',
        'authorizeWithApprovers',
      );
    }
    this.authorizations.set(paymentId, {
      status: 1,
      workspaceId,
      agentId: toAgentBytes32(input.agentId),
      providerId: toProviderBytes32(input.providerId),
      payTo: input.payTo,
      asset: FAKE_SETTLEMENT_TARGET.asset,
      amountBaseUnits: input.amountBaseUnits,
      policyHash: normalizePolicyHash(input.policyHash),
      policyVersion: input.policyVersion,
      requestFingerprint: hashBytes32(input.requestFingerprint),
      approvalRef: input.approvalRef,
      hook: ethers.ZeroAddress,
      hookDataHash: ethers.ZeroHash,
      expiresAt: input.expiresAt,
      chainId: 31337n,
      approverCount: mustVerify ? input.approvers.length : 0,
      consumedAt: 0n,
    });
    return this.tx();
  }
  async executePayment(
    paymentId: string,
    agentId: string,
    payTo: string,
    amount: bigint,
  ): Promise<ChainWriteResult> {
    const id = toPaymentBytes32(paymentId);
    const auth = this.authorizations.get(id);
    if (!auth || auth.status !== 1) {
      if (auth?.status === 2)
        return {
          txHash: ethers.id(`fake-payment:${paymentId}`),
          blockNumber: 0,
          alreadyDone: true,
        };
      throw new ChainRevertError(
        'PaymentManager: not authorized',
        'AegoraSpendVault',
        'executePayment',
      );
    }
    if (
      auth.amountBaseUnits !== amount ||
      auth.agentId !== toAgentBytes32(agentId) ||
      auth.payTo.toLowerCase() !== payTo.toLowerCase()
    )
      throw new ChainRevertError(
        'PaymentManager: bound fields mismatch',
        'AegoraSpendVault',
        'executePayment',
      );
    const balance = this.vaultBalances.get(auth.agentId) ?? 0n;
    if (balance < amount)
      throw new ChainRevertError(
        'InsufficientBalance',
        'AegoraSpendVault',
        'executePayment',
      );
    const spent = this.spentToday.get(auth.agentId) ?? 0n;
    const dailyLimit = this.dailyLimits.get(auth.agentId) ?? 0n;
    if (dailyLimit === 0n || spent + amount > dailyLimit)
      throw new ChainRevertError(
        'DailyLimitExceeded',
        'AegoraSpendVault',
        'executePayment',
      );
    this.vaultBalances.set(auth.agentId, balance - amount);
    this.spentToday.set(auth.agentId, spent + amount);
    auth.status = 2;
    return { ...this.tx(), txHash: ethers.id(`fake-payment:${paymentId}`) };
  }
  /** Test helper: the real vault is funded by a fund manager, not the backend. */
  fundVault(agentId: string, amount: bigint): void {
    const id = toAgentBytes32(agentId);
    this.vaultBalances.set(id, (this.vaultBalances.get(id) ?? 0n) + amount);
  }
  setDailyLimitForTest(agentId: string, limit: bigint): void {
    this.dailyLimits.set(toAgentBytes32(agentId), limit);
  }
  setWorkspaceApprovalPolicyForTest(
    workspaceId: string,
    approvers: string[],
    threshold: number,
  ): void {
    const id = toWorkspaceBytes32(workspaceId);
    this.workspaceThresholds.set(id, threshold);
    this.workspaceApprovers.set(
      id,
      new Set(approvers.map((signer) => signer.toLowerCase())),
    );
  }
  async getSettlementTarget(): Promise<SettlementTarget> {
    return FAKE_SETTLEMENT_TARGET;
  }
  async getRegistryIdentity(): Promise<ChainIdentity> {
    return {
      chainId: FAKE_SETTLEMENT_TARGET.chainId,
      registryAddress: FAKE_REGISTRY_ADDRESS,
      configuredChainId: FAKE_SETTLEMENT_TARGET.chainId,
      configuredRegistryAddress: FAKE_REGISTRY_ADDRESS,
    };
  }
  async isAssetAllowed(asset: string): Promise<boolean> {
    return asset.toLowerCase() === FAKE_SETTLEMENT_TARGET.asset.toLowerCase();
  }
  async getAuthorization(paymentId: string): Promise<AuthorizationView> {
    return (
      this.authorizations.get(toPaymentBytes32(paymentId)) ?? {
        status: 0,
        workspaceId: ethers.ZeroHash,
        agentId: ethers.ZeroHash,
        providerId: ethers.ZeroHash,
        payTo: ethers.ZeroAddress,
        asset: ethers.ZeroAddress,
        amountBaseUnits: 0n,
        policyHash: ethers.ZeroHash,
        policyVersion: 0n,
        requestFingerprint: ethers.ZeroHash,
        approvalRef: ethers.ZeroHash,
        hook: ethers.ZeroAddress,
        hookDataHash: ethers.ZeroHash,
        expiresAt: 0n,
        chainId: 0n,
        approverCount: 0,
        consumedAt: 0n,
      }
    );
  }
  async isReadyForSettlement(
    paymentId: string,
    agentId: string,
    payTo: string,
    amount: bigint,
  ): Promise<boolean> {
    const auth = this.authorizations.get(toPaymentBytesString(paymentId));
    return (
      !!auth &&
      auth.status === 1 &&
      auth.agentId === toAgentBytes32(agentId) &&
      auth.payTo.toLowerCase() === payTo.toLowerCase() &&
      auth.amountBaseUnits === amount
    );
  }
  async getBlockTimestamp(): Promise<bigint> {
    return BigInt(Math.floor(Date.now() / 1000));
  }
  async getVaultBalance(agentId: string, _asset?: string): Promise<bigint> {
    return this.vaultBalances.get(toAgentBytes32(agentId)) ?? 0n;
  }
  async getSpentToday(agentId: string, _asset?: string): Promise<bigint> {
    return this.spentToday.get(toAgentBytes32(agentId)) ?? 0n;
  }
  async getDailyLimit(agentId: string, _asset?: string): Promise<bigint> {
    return this.dailyLimits.get(toAgentBytes32(agentId)) ?? 0n;
  }
  async getAgentAssetLimit(
    agentId: string,
    asset: string,
  ): Promise<AgentAssetLimit> {
    const agent = this.agents.get(toAgentBytes32(agentId));
    const configured =
      asset.toLowerCase() === FAKE_SETTLEMENT_TARGET.asset.toLowerCase() &&
      Boolean(agent?.limitsConfigured);
    return {
      hardLimitBaseUnits: configured ? agent!.hardLimit : 0n,
      autonomousLimitBaseUnits: configured ? agent!.autonomousLimit : 0n,
      configured,
    };
  }
  async getWorkspaceApprovalThreshold(workspaceId: string): Promise<number> {
    return this.workspaceThresholds.get(toWorkspaceBytes32(workspaceId)) ?? 0;
  }
  async isWorkspaceApprover(
    workspaceId: string,
    signer: string,
  ): Promise<boolean> {
    return (
      this.workspaceApprovers
        .get(toWorkspaceBytes32(workspaceId))
        ?.has(signer.toLowerCase()) ?? false
    );
  }
  async getPaymentApprovalDomain(): Promise<PaymentApprovalDomain> {
    return {
      chainId: FAKE_SETTLEMENT_TARGET.chainId,
      verifyingContract: '0x00000000000000000000000000000000000000a6',
    };
  }

  async isVaultAgentRevoked(_agentId: string): Promise<boolean> {
    return false;
  }

  async anchorReceipt(
    paymentId: string,
    receiptHash: string,
  ): Promise<ChainWriteResult> {
    const key = toPaymentBytes32(paymentId);
    const existing = this.receipts.get(key);
    if (existing) {
      if (existing.toLowerCase() !== receiptHash.toLowerCase()) {
        throw new ChainRevertError(
          'EvidenceRegistry: payment already anchored',
          'AegoraEvidenceRegistry',
          'anchorReceipt',
        );
      }
      return { txHash: null, blockNumber: this.sequence, alreadyDone: true };
    }
    this.receipts.set(key, receiptHash);
    return this.tx();
  }

  async receiptExists(paymentId: string): Promise<boolean> {
    return this.receipts.has(toPaymentBytes32(paymentId));
  }

  async getReceipt(paymentId: string): Promise<{ receiptHash: string | null }> {
    return {
      receiptHash: this.receipts.get(toPaymentBytes32(paymentId)) ?? null,
    };
  }
}

function toPaymentBytesString(id: string): string {
  return toPaymentBytes32(id);
}

function scopedProviderId(workspaceId: string, providerId: string): string {
  return `${toWorkspaceBytes32(workspaceId)}:${toProviderBytes32(providerId)}`;
}

function hashBytes32(value: string): string {
  const trimmed = value.trim();
  if (/^(0x)?[0-9a-fA-F]{64}$/.test(trimmed)) {
    return `0x${trimmed.replace(/^0x/i, '').toLowerCase()}`;
  }
  return ethers.id(trimmed);
}
