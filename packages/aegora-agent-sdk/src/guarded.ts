import type { AegoraClient, PreflightResult, TransactionResult } from './client';
import { buildPreflightRequest, type PreflightInput } from './preflight';

export type GuardedPaymentResult = {
  preflight: PreflightResult;
  /** Present only when decision is ALLOW and settle was attempted. */
  transaction: TransactionResult | null;
  settled: boolean;
};

/**
 * Validate → preflight → settle **only on ALLOW**.
 * REVIEW/BLOCK never settle. Does not accept signing keys.
 */
export async function runGuardedPaymentIntent(
  client: AegoraClient,
  input: PreflightInput,
): Promise<GuardedPaymentResult> {
  const built = buildPreflightRequest(input);
  if (!built.ok) {
    const message = Object.values(built.errors).join('; ');
    throw new Error(`Invalid preflight input: ${message}`);
  }

  const preflight = await client.preflight(built.body);
  if (preflight.decision !== 'ALLOW') {
    return { preflight, transaction: null, settled: false };
  }

  const transaction = await client.settle(preflight.requestId);
  return { preflight, transaction, settled: true };
}
