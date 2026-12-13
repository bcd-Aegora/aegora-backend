import { promises as dnsPromises, type LookupAddress } from 'node:dns';
import type { LookupFunction } from 'node:net';
import { isBlockedAddress } from './outbound-url-policy';

export type HostResolver = (hostname: string) => Promise<LookupAddress[]>;

export class BlockedTargetError extends Error {
  constructor() {
    super('Host resolves to a blocked address');
    this.name = 'BlockedTargetError';
  }
}

export const defaultResolver: HostResolver = (hostname) =>
  dnsPromises.lookup(hostname, { all: true, verbatim: true });

/**
 * Runs inside the socket setup, so the check applies to the address actually
 * connected to. A hostname that resolves to any blocked address (for example
 * a rebinding attack) is refused. Every answer is checked, not only the first.
 */
export function guardedLookup(
  resolve: HostResolver,
  allowLoopback: boolean,
  makeError: () => Error = () => new BlockedTargetError(),
): LookupFunction {
  return (hostname, options, callback) => {
    const wantsAll = typeof options === 'object' && options.all === true;
    resolve(hostname).then(
      (addresses) => {
        if (
          addresses.length === 0 ||
          addresses.some((entry) =>
            isBlockedAddress(entry.address, { allowLoopback }),
          )
        ) {
          const error = makeError();
          if (wantsAll) callback(error, []);
          else callback(error, '', 0);
          return;
        }
        if (wantsAll) callback(null, addresses);
        else callback(null, addresses[0].address, addresses[0].family);
      },
      (error: Error) => {
        if (wantsAll) callback(error, []);
        else callback(error, '', 0);
      },
    );
  };
}
