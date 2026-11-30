import { createHash } from 'node:crypto';

export type FingerprintInput = {
  agentId: string;
  amountBaseUnits: string;
  asset: string;
  network: string;
  providerId: string;
  category: string | null;
  orderId: string | null;
};

export function requestFingerprint(input: FingerprintInput): string {
  const payload = JSON.stringify({
    agentId: input.agentId,
    amountBaseUnits: input.amountBaseUnits,
    asset: input.asset.trim(),
    category: input.category?.trim() ?? null,
    network: input.network.trim(),
    providerId: input.providerId.trim(),
    // Left out when absent, so fingerprints already stored stay valid.
    ...(input.orderId ? { orderId: input.orderId } : {}),
  });
  return createHash('sha256').update(payload).digest('hex');
}
