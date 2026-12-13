import { BlockList, isIP } from 'node:net';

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
