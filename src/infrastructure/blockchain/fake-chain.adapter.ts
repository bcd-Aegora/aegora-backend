import { Injectable } from '@nestjs/common';
import { ethers } from 'ethers';
import type {
  AuthorizationView,
  ChainPort,
  ChainWriteResult,
  ManagedEntityStatus,
  ReceiptView,
  SettlementTarget,
} from './chain.port';
import {
  toAgentBytes32,
  toPaymentBytes32,
  toProviderBytes32,
  normalizePolicyHash,
} from './chain-ids';
import { ChainRevertError } from './chain.errors';

export const FAKE_SETTLEMENT_TARGET: SettlementTarget = {
  chainId: 31337,
  asset: '0x00000000000000000000000000000000000000a5',
};

@Injectable()
export class FakeChainAdapter implements ChainPort {
  private sequence = 0;
  private agents = new Map<
    string,
    { status: ManagedEntityStatus; hardLimit: bigint }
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
  private evidence = new Set<string>();
  private receipts = new Map<string, ReceiptView>();
  private authorizations = new Map<string, AuthorizationView>();
  private vaultBalances = new Map<string, bigint>();
  private spentToday = new Map<string, bigint>();

  private tx(): ChainWriteResult {
    this.sequence += 1;
    return {
      txHash: null,
      blockNumber: this.sequence,
      alreadyDone: false,
    };
  }

  async registerAgent(
    agentId: string,
    hardLimit: bigint,
    _metadataHash?: string,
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
    this.agents.set(id, { status: 'ACTIVE', hardLimit });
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
  async setAgentHardLimit(
    agentId: string,
    limit: bigint,
  ): Promise<ChainWriteResult> {
    const id = toAgentBytes32(agentId);
    const current = this.agents.get(id);
    if (!current)
      throw new ChainRevertError(
        'Registry: unknown agent',
        'AegoraRegistry',
        'setAgentHardLimit',
      );
    current.hardLimit = limit;
    return this.tx();
  }
  async registerProvider(
    providerId: string,
    payTo: string,
    _metadataHash?: string,
  ): Promise<ChainWriteResult> {
    const id = toProviderBytes32(providerId);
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
    providerId: string,
    status: ManagedEntityStatus,
  ): Promise<ChainWriteResult> {
    const id = toProviderBytes32(providerId);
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
    providerId: string,
    payTo: string,
  ): Promise<ChainWriteResult> {
    const id = toProviderBytes32(providerId);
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
  ): Promise<ChainWriteResult> {
    const id = toAgentBytes32(agentId);
    const current = this.policies.get(id);
    const normalized = normalizePolicyHash(policyHash);
    if (
      current &&
      current.hash === normalized &&
      current.version === version &&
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
      expiresAt: 0n,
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
  async authorizePayment(input: {
    paymentId: string;
    agentId: string;
    providerId: string;
    payTo: string;
    amountBaseUnits: bigint;
    policyHash: string;
    policyVersion: bigint;
    approvalRef: string;
    expiresAt: bigint;
  }): Promise<ChainWriteResult> {
    const paymentId = toPaymentBytes32(input.paymentId);
    const existing = this.authorizations.get(paymentId);
    if (existing) {
      if (
        existing.status === 1 &&
        existing.agentId === toAgentBytes32(input.agentId) &&
        existing.providerId === toProviderBytes32(input.providerId) &&
        existing.payTo.toLowerCase() === input.payTo.toLowerCase() &&
        existing.amountBaseUnits === input.amountBaseUnits
      )
        return {
          txHash: null,
          blockNumber: 0,
          alreadyDone: true,
        };
      throw new ChainRevertError(
        'PaymentManager: paymentId used',
        'AegoraPaymentManager',
        'authorize',
      );
    }
    const agent = this.agents.get(toAgentBytes32(input.agentId));
    if (!agent || agent.status !== 'ACTIVE')
      throw new ChainRevertError(
        'PaymentManager: agent not active',
        'AegoraPaymentManager',
        'authorize',
      );
    const provider = this.providers.get(toProviderBytes32(input.providerId));
    if (!provider || provider.status !== 'ACTIVE')
      throw new ChainRevertError(
        'PaymentManager: provider not active',
        'AegoraPaymentManager',
        'authorize',
      );
    if (provider.payTo.toLowerCase() !== input.payTo.toLowerCase())
      throw new ChainRevertError(
        'PaymentManager: payTo mismatch registry',
        'AegoraPaymentManager',
        'authorize',
      );
    if (input.amountBaseUnits > agent.hardLimit)
      throw new ChainRevertError(
        'PaymentManager: hard limit exceeded',
        'AegoraPaymentManager',
        'authorize',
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
        'authorize',
      );
    this.authorizations.set(paymentId, {
      status: 1,
      agentId: toAgentBytes32(input.agentId),
      providerId: toProviderBytes32(input.providerId),
      payTo: input.payTo,
      asset: FAKE_SETTLEMENT_TARGET.asset,
      amountBaseUnits: input.amountBaseUnits,
      policyHash: normalizePolicyHash(input.policyHash),
      policyVersion: input.policyVersion,
      approvalRef: ethers.ZeroHash,
      expiresAt: input.expiresAt,
      chainId: 31337n,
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
  async getSettlementTarget(): Promise<SettlementTarget> {
    return FAKE_SETTLEMENT_TARGET;
  }
  async anchorEvidence(hash: string): Promise<ChainWriteResult> {
    if (!ethers.isHexString(hash, 32)) {
      throw new ChainRevertError(
        'Evidence hash must be exactly 32 bytes',
        'AegoraRegistry',
        'anchorEvidence',
      );
    }
    const normalized = ethers.hexlify(hash).toLowerCase();
    if (this.evidence.has(normalized))
      return { txHash: null, blockNumber: 0, alreadyDone: true };
    this.evidence.add(normalized);
    return this.tx();
  }

  async anchorReceipt(
    receiptKey: string,
    receiptHash: string,
  ): Promise<ChainWriteResult> {
    if (!ethers.isHexString(receiptHash, 32)) {
      throw new ChainRevertError(
        'Receipt hash must be exactly 32 bytes',
        'AegoraRegistry',
        'anchorReceipt',
      );
    }
    const key = toPaymentBytes32(receiptKey);
    const hash = ethers.hexlify(receiptHash).toLowerCase();
    if (hash === ethers.ZeroHash)
      throw new ChainRevertError(
        'Registry: zero evidence',
        'AegoraRegistry',
        'anchorReceipt',
      );
    const current = this.receipts.get(key);
    if (current) {
      if (current.receiptHash.toLowerCase() === hash)
        return { txHash: null, blockNumber: 0, alreadyDone: true };
      throw new ChainRevertError(
        'Registry: receipt key exists with a different hash',
        'AegoraRegistry',
        'anchorReceipt',
      );
    }
    if (this.evidence.has(hash))
      throw new ChainRevertError(
        'Registry: evidence exists',
        'AegoraRegistry',
        'anchorReceipt',
      );
    this.receipts.set(key, {
      receiptHash: hash,
      anchoredAt: BigInt(Math.floor(Date.now() / 1000)),
      anchoredBy: ethers.ZeroAddress,
    });
    this.evidence.add(hash);
    return this.tx();
  }

  async receiptExists(receiptKey: string): Promise<boolean> {
    return this.receipts.has(toPaymentBytes32(receiptKey));
  }

  async getReceipt(receiptKey: string): Promise<ReceiptView> {
    return (
      this.receipts.get(toPaymentBytes32(receiptKey)) ?? {
        receiptHash: ethers.ZeroHash,
        anchoredAt: 0n,
        anchoredBy: ethers.ZeroAddress,
      }
    );
  }
  async getAuthorization(paymentId: string): Promise<AuthorizationView> {
    return (
      this.authorizations.get(toPaymentBytes32(paymentId)) ?? {
        status: 0,
        agentId: ethers.ZeroHash,
        providerId: ethers.ZeroHash,
        payTo: ethers.ZeroAddress,
        asset: ethers.ZeroAddress,
        amountBaseUnits: 0n,
        policyHash: ethers.ZeroHash,
        policyVersion: 0n,
        approvalRef: ethers.ZeroHash,
        expiresAt: 0n,
        chainId: 0n,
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
  async getVaultBalance(agentId: string): Promise<bigint> {
    return this.vaultBalances.get(toAgentBytes32(agentId)) ?? 0n;
  }
  async getSpentToday(agentId: string): Promise<bigint> {
    return this.spentToday.get(toAgentBytes32(agentId)) ?? 0n;
  }
  async hasEvidence(hash: string): Promise<boolean> {
    if (!ethers.isHexString(hash, 32)) return false;
    return this.evidence.has(ethers.hexlify(hash).toLowerCase());
  }

  async isVaultAgentRevoked(_agentId: string): Promise<boolean> {
    return false;
  }
}

function toPaymentBytesString(id: string): string {
  return toPaymentBytes32(id);
}
