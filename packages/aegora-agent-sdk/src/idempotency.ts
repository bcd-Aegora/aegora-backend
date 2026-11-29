import { AegoraApiError } from './errors';

const DEFINITE_REJECTION = new Set([400, 401, 403, 404, 409, 410, 422]);

/**
 * Whether a new idempotency key is safe after a send.
 * After timeout / network / 5xx, keep the key — the request may have reached the API.
 */
export function shouldRotateKey(error: unknown): boolean {
  if (error === null) return true;
  return error instanceof AegoraApiError && DEFINITE_REJECTION.has(error.status);
}

export function newIdempotencyKey(prefix = 'pf'): string {
  const rand =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return `${prefix}_${rand}`;
}
