import type { PaymentRequired, PaymentRequirements } from '@x402/core/types';

export const X402_NETWORK = 'eip155:84532';
export const X402_USDC = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';
export const X402_USDC_EXTRA = { name: 'USDC', version: '2' } as const;
export const MAX_TIMEOUT_SECONDS = 600;
export const MAX_BODY_BYTES = 256 * 1024;

export function selectRequirement(
  required: PaymentRequired,
  expected: { payTo: string; maxPrice: string; amount?: string },
): { requirement: PaymentRequirements } | { reason: string } {
  if (required.x402Version !== 2)
    return { reason: 'Only x402 version 2 is supported' };
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const requirement = required.accepts.find(
    (option) =>
      option.scheme === 'exact' &&
      option.network === X402_NETWORK &&
      same(option.asset, X402_USDC),
  );
  if (!requirement) return { reason: 'No Base Sepolia USDC option offered' };
  const extra = (requirement.extra ?? {}) as Record<string, unknown>;
  if (extra.assetTransferMethod && extra.assetTransferMethod !== 'eip3009') {
    return { reason: 'Only EIP-3009 transfers are supported' };
  }
  if (
    extra.name !== X402_USDC_EXTRA.name ||
    extra.version !== X402_USDC_EXTRA.version
  ) {
    return { reason: 'Unexpected token name or version' };
  }
  if (!same(requirement.payTo, expected.payTo)) {
    return { reason: 'Service asks for a different recipient than registered' };
  }
  if (!/^[1-9]\d*$/.test(requirement.amount))
    return { reason: 'Invalid price' };
  if (BigInt(requirement.amount) > BigInt(expected.maxPrice)) {
    return { reason: 'Price is above the service limit' };
  }
  if (
    expected.amount !== undefined &&
    BigInt(requirement.amount) !== BigInt(expected.amount)
  ) {
    return { reason: 'Price differs from the preflighted amount' };
  }
  if (!(requirement.maxTimeoutSeconds <= MAX_TIMEOUT_SECONDS)) {
    return { reason: 'Payment window is longer than allowed' };
  }
  return { requirement };
}

/** Unused after `validBefore` can never be used later: the token rejects it. */
export function classifyAttempt(
  state: { used: boolean; blockTime: Date },
  validBefore: Date,
): 'SETTLED' | 'FAILED' | 'UNKNOWN' {
  if (state.used) return 'SETTLED';
  return state.blockTime >= validBefore ? 'FAILED' : 'UNKNOWN';
}
