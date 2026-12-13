import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';
import { isIP } from 'node:net';
import { isBlockedAddress } from '../../infrastructure/http/outbound-url-policy';

export { isBlockedAddress };

/** DI token for the URL policy derived from NODE_ENV. */
export const WEBHOOK_URL_POLICY = Symbol('WEBHOOK_URL_POLICY');

export type WebhookUrlPolicy = {
  /**
   * Production: https only, and no loopback. Other environments also accept
   * http and loopback so a local receiver can be tested.
   * Private, link-local, and metadata ranges are blocked everywhere.
   */
  production: boolean;
};

function invalid(reason: string): AppError {
  // Never echo the URL: it may carry tokens in the path or query.
  return new AppError(
    ErrorCodes.VALIDATION_ERROR,
    `Webhook URL ${reason}`,
    400,
  );
}

/**
 * Validates a webhook endpoint URL before it is stored or delivered to.
 * This is the first SSRF check. DNS results are checked again at delivery time.
 */
export function parseWebhookUrl(raw: string, policy: WebhookUrlPolicy): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw invalid('must be an absolute URL');
  }

  if (policy.production) {
    if (url.protocol !== 'https:') throw invalid('must use https');
  } else if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw invalid('must use http or https');
  }

  if (url.username || url.password) {
    throw invalid('must not contain credentials');
  }

  const host = url.hostname.replace(/^\[(.*)\]$/, '$1').toLowerCase();
  if (!host) throw invalid('must include a host');

  if (isIP(host)) {
    if (isBlockedAddress(host, { allowLoopback: !policy.production })) {
      throw invalid(
        'must not target a private, loopback, or link-local address',
      );
    }
  } else if (
    policy.production &&
    (host === 'localhost' || host.endsWith('.localhost'))
  ) {
    throw invalid('must not target localhost');
  }

  return url;
}
