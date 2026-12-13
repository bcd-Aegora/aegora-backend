export const WEBHOOK_QUEUE = 'webhook-delivery';

/** Wait before attempts 2 to 6. After the last one the delivery is FAILED. */
export const RETRY_DELAYS_MS = [
  60_000,
  5 * 60_000,
  30 * 60_000,
  2 * 60 * 60_000,
  6 * 60 * 60_000,
] as const;

export const MAX_DELIVERY_ATTEMPTS = RETRY_DELAYS_MS.length + 1;

/** A claimed delivery is left alone this long; a crashed sender's is retried. */
export const DELIVERY_LEASE_MS = 60_000;

export const DELIVERY_RETENTION_MS = 30 * 24 * 60 * 60_000;
