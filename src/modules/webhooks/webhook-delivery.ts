import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import {
  defaultResolver,
  guardedLookup,
  type HostResolver,
} from '../../infrastructure/http/guarded-lookup';
import { parseWebhookUrl, type WebhookUrlPolicy } from './webhook-url-policy';

export type { HostResolver };

export class WebhookTargetBlockedError extends Error {
  constructor() {
    super('Webhook host resolves to a blocked address');
    this.name = 'WebhookTargetBlockedError';
  }
}

/**
 * POSTs a signed webhook body. Redirects are not followed, so a receiver cannot
 * bounce the request to an internal address. Resolves with the status code for
 * any HTTP response, including non-2xx. Rejects on blocked targets, timeouts,
 * and network errors.
 */
export async function deliverSignedWebhook(input: {
  url: string;
  headers: Record<string, string>;
  body: string;
  policy: WebhookUrlPolicy;
  timeoutMs?: number;
  resolve?: HostResolver;
}): Promise<{ statusCode: number }> {
  // Re-validate on every delivery. Rows may predate a policy change.
  const url = parseWebhookUrl(input.url, input.policy);
  const allowLoopback = !input.policy.production;
  const send = url.protocol === 'https:' ? httpsRequest : httpRequest;

  return new Promise((resolve, reject) => {
    const req = send(
      {
        protocol: url.protocol,
        hostname: url.hostname.replace(/^\[(.*)\]$/, '$1'),
        port: url.port || undefined,
        path: `${url.pathname}${url.search}`,
        method: 'POST',
        headers: {
          ...input.headers,
          'content-length': Buffer.byteLength(input.body),
        },
        lookup: guardedLookup(
          input.resolve ?? defaultResolver,
          allowLoopback,
          () => new WebhookTargetBlockedError(),
        ),
        timeout: input.timeoutMs ?? 5000,
      },
      (response) => {
        response.resume();
        resolve({ statusCode: response.statusCode ?? 0 });
      },
    );
    req.on('timeout', () => {
      req.destroy(new Error('Webhook delivery timed out'));
    });
    req.on('error', reject);
    req.end(input.body);
  });
}
