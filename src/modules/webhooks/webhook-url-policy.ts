import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';
import { BlockList, isIP } from 'node:net';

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

type Family = 'ipv4' | 'ipv6';

const NON_PUBLIC = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  NON_PUBLIC.addSubnet(address, prefix, 'ipv4');
}
// Do not add ::ffff:0:0/96 here. Node's BlockList matches IPv4 addresses
// against IPv6 rules through their mapped form, so that rule would block
// every public IPv4 address. IPv4-mapped literals are handled explicitly below.
for (const [address, prefix] of [
  ['::', 128],
  ['::1', 128],
  // NAT64 can embed a private IPv4 address.
  ['64:ff9b::', 96],
  ['100::', 64],
  ['2001:db8::', 32],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const) {
  NON_PUBLIC.addSubnet(address, prefix, 'ipv6');
}

const LOOPBACK = new BlockList();
LOOPBACK.addSubnet('127.0.0.0', 8, 'ipv4');
LOOPBACK.addAddress('::1', 'ipv6');

function familyOf(address: string): Family | null {
  const version = isIP(address);
  if (version === 4) return 'ipv4';
  if (version === 6) return 'ipv6';
  return null;
}

// ::ffff:a.b.c.d, in dotted or hex form, and the uncompressed 0:0:0:0:0:ffff: form.
const IPV4_MAPPED = /^::ffff:|^(?:0{1,4}:){5}ffff:/i;

/** True for loopback, private, link-local, multicast, reserved, and metadata addresses. */
export function isBlockedAddress(
  address: string,
  options: { allowLoopback: boolean },
): boolean {
  const family = familyOf(address);
  if (!family) return true;
  // Mapped addresses are refused whole. Whether the embedded IPv4 is public
  // does not matter here, since real receivers never need this form.
  if (family === 'ipv6' && IPV4_MAPPED.test(address)) return true;
  if (options.allowLoopback && LOOPBACK.check(address, family)) return false;
  return NON_PUBLIC.check(address, family);
}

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
