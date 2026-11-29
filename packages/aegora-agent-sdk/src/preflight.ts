export type PreflightInput = {
  agentId: string;
  providerId: string;
  amountBaseUnits: string;
  asset: string;
  network: string;
  category?: string;
  idempotencyKey: string;
};

export type PreflightBody = {
  agentId: string;
  idempotencyKey: string;
  amountBaseUnits: string;
  asset: string;
  network: string;
  providerId: string;
  category?: string;
};

export type BuildResult =
  | { ok: true; body: PreflightBody }
  | { ok: false; errors: Record<string, string> };

/**
 * Client-side shape checks only. The backend owns every financial rule.
 */
export function buildPreflightRequest(input: PreflightInput): BuildResult {
  const errors: Record<string, string> = {};
  const agentId = input.agentId.trim();
  const providerId = input.providerId.trim();
  const amountBaseUnits = input.amountBaseUnits.trim();
  const asset = input.asset.trim();
  const network = input.network.trim();
  const category = input.category?.trim() ?? '';
  const idempotencyKey = input.idempotencyKey.trim();

  if (!agentId) errors.agentId = 'agentId is required';
  if (!providerId) errors.providerId = 'providerId is required';
  if (!/^[1-9]\d*$/.test(amountBaseUnits)) {
    errors.amountBaseUnits =
      'amountBaseUnits must be a positive integer string with no leading zeros';
  }
  if (!asset) errors.asset = 'asset is required';
  if (!network) errors.network = 'network is required';
  if (!idempotencyKey) errors.idempotencyKey = 'idempotencyKey is required';

  if (Object.keys(errors).length > 0) return { ok: false, errors };

  return {
    ok: true,
    body: {
      agentId,
      idempotencyKey,
      amountBaseUnits,
      asset,
      network,
      providerId,
      ...(category ? { category } : {}),
    },
  };
}
