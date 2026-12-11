import { Injectable } from '@nestjs/common';
import type { ChainPort } from './chain.port';
import { ChainDisabledError } from './chain.errors';

@Injectable()
export class DisabledChainAdapter implements ChainPort {
  private disabled(): never {
    throw new ChainDisabledError();
  }

  getSettlementTarget(): Promise<never> {
    return Promise.resolve().then(() => this.disabled());
  }
  getRegistryIdentity(): Promise<never> {
    return Promise.resolve().then(() => this.disabled());
  }
  getPolicyAnchor(): Promise<never> {
    return Promise.resolve().then(() => this.disabled());
  }
  isAssetAllowed(): Promise<never> {
    return Promise.resolve().then(() => this.disabled());
  }
  getBlockTimestamp(): Promise<never> {
    return Promise.resolve().then(() => this.disabled());
  }
  registerAgent(): Promise<never> {
    return Promise.resolve().then(() => this.disabled());
  }
  setAgentStatus(): Promise<never> {
    return Promise.resolve().then(() => this.disabled());
  }
  setAgentHardLimit(): Promise<never> {
    return Promise.resolve().then(() => this.disabled());
  }
  setAgentAssetLimits(): Promise<never> {
    return Promise.resolve().then(() => this.disabled());
  }
  registerProvider(): Promise<never> {
    return Promise.resolve().then(() => this.disabled());
  }
  setProviderStatus(): Promise<never> {
    return Promise.resolve().then(() => this.disabled());
  }
  setProviderPayTo(): Promise<never> {
    return Promise.resolve().then(() => this.disabled());
  }
  anchorPolicy(): Promise<never> {
    return Promise.resolve().then(() => this.disabled());
  }
  revokePolicy(): Promise<never> {
    return Promise.resolve().then(() => this.disabled());
  }
  setPolicyExpiry(): Promise<never> {
    return Promise.resolve().then(() => this.disabled());
  }
  isPolicyActive(): Promise<never> {
    return Promise.resolve().then(() => this.disabled());
  }
  authorizePayment(): Promise<never> {
    return Promise.resolve().then(() => this.disabled());
  }
  executePayment(): Promise<never> {
    return Promise.resolve().then(() => this.disabled());
  }
  anchorEvidence(): Promise<never> {
    return Promise.resolve().then(() => this.disabled());
  }
  anchorReceipt(): Promise<never> {
    return Promise.resolve().then(() => this.disabled());
  }
  receiptExists(): Promise<never> {
    return Promise.resolve().then(() => this.disabled());
  }
  getReceipt(): Promise<never> {
    return Promise.resolve().then(() => this.disabled());
  }
  getAuthorization(): Promise<never> {
    return Promise.resolve().then(() => this.disabled());
  }
  isReadyForSettlement(): Promise<never> {
    return Promise.resolve().then(() => this.disabled());
  }
  getVaultBalance(): Promise<never> {
    return Promise.resolve().then(() => this.disabled());
  }
  getSpentToday(): Promise<never> {
    return Promise.resolve().then(() => this.disabled());
  }
  hasEvidence(): Promise<never> {
    return Promise.resolve().then(() => this.disabled());
  }
  getAgentAssetLimit(): Promise<never> {
    return Promise.resolve().then(() => this.disabled());
  }
  getWorkspaceApprovalThreshold(): Promise<never> {
    return Promise.resolve().then(() => this.disabled());
  }
  isWorkspaceApprover(): Promise<never> {
    return Promise.resolve().then(() => this.disabled());
  }
  getPaymentApprovalDomain(): Promise<never> {
    return Promise.resolve().then(() => this.disabled());
  }
  getDailyLimit(): Promise<never> {
    return Promise.resolve().then(() => this.disabled());
  }
  isVaultAgentRevoked(): Promise<never> {
    return Promise.resolve().then(() => this.disabled());
  }
}
