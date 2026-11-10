import { createHash } from 'node:crypto';

export type FingerprintInput = {
  agentId: string;
  amountBaseUnits: string;
  asset: string;
  network: string;
  providerId: string;
  category: string | null;
};

export function requestFingerprint(input: FingerprintInput): string {
  const payload = JSON.stringify({
    agentId: input.agentId,
    amountBaseUnits: input.amountBaseUnits,
    asset: input.asset.trim(),
    category: input.category?.trim() ?? null,
    network: input.network.trim(),
    providerId: input.providerId.trim(),
  });
  return createHash('sha256').update(payload).digest('hex');
}
