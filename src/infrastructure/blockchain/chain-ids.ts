import { ethers } from 'ethers';

export function toAgentBytes32(agentId: string): string {
  return ethers.id(agentId);
}

export function toProviderBytes32(providerId: string): string {
  return ethers.id(providerId);
}

export function toWorkspaceBytes32(workspaceId: string): string {
  return ethers.id(workspaceId);
}

export function toPaymentBytes32(paymentRequestId: string): string {
  return ethers.id(paymentRequestId);
}

export function normalizePolicyHash(policyHash: string): string {
  if (policyHash.startsWith('0x') || policyHash.startsWith('0X')) {
    throw new Error(
      'Policy hash must be 64 hexadecimal characters without a 0x prefix',
    );
  }
  if (!/^([0-9a-fA-F]{64})$/.test(policyHash)) {
    throw new Error(
      'Policy hash must be exactly 32 bytes (64 hexadecimal characters)',
    );
  }
  return `0x${policyHash.toLowerCase()}`;
}
