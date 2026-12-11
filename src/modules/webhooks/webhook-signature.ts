import { createHmac, timingSafeEqual } from 'node:crypto';

/** Receivers reject signatures whose timestamp is further than this from their clock. */
export const WEBHOOK_SIGNATURE_TOLERANCE_SECONDS = 300;

/**
 * Builds the `x-aegora-signature` header value:
 * `t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<body>")>`.
 */
export function signWebhookPayload(
  secret: string,
  timestamp: string,
  body: string,
): string {
  const sig = createHmac('sha256', secret)
    .update(`${timestamp}.${body}`)
    .digest('hex');
  return `t=${timestamp},v1=${sig}`;
}

/**
 * Receiver-side check for the header produced by `signWebhookPayload`.
 * Exported so the same rules can be tested and reused by SDKs.
 */
export function verifyWebhookSignature(input: {
  secret: string;
  header: string;
  body: string;
  nowSeconds?: number;
  toleranceSeconds?: number;
}): boolean {
  const fields = new Map<string, string>();
  for (const part of input.header.split(',')) {
    const separator = part.indexOf('=');
    if (separator > 0) {
      fields.set(
        part.slice(0, separator).trim(),
        part.slice(separator + 1).trim(),
      );
    }
  }

  const timestamp = fields.get('t');
  const signature = fields.get('v1');
  if (!timestamp || !/^\d+$/.test(timestamp)) return false;
  if (!signature || !/^[a-f0-9]{64}$/.test(signature)) return false;

  const now = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  const tolerance =
    input.toleranceSeconds ?? WEBHOOK_SIGNATURE_TOLERANCE_SECONDS;
  if (Math.abs(now - Number(timestamp)) > tolerance) return false;

  const expected = createHmac('sha256', input.secret)
    .update(`${timestamp}.${input.body}`)
    .digest();
  return timingSafeEqual(expected, Buffer.from(signature, 'hex'));
}
