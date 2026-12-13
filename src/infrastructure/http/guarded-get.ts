import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import {
  defaultResolver,
  guardedLookup,
  type HostResolver,
} from './guarded-lookup';
import { isBlockedAddress } from './outbound-url-policy';

export type GuardedResponse = {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
  truncated: boolean;
};

/** Throws unless the URL may be called. Never echo the URL: it can hold tokens. */
export function parseOutboundUrl(raw: string, production: boolean): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('URL must be absolute');
  }
  const okProtocol =
    url.protocol === 'https:' || (!production && url.protocol === 'http:');
  if (!okProtocol) throw new Error('URL must use https');
  if (url.username || url.password) {
    throw new Error('URL must not contain credentials');
  }
  const host = url.hostname.replace(/^\[(.*)\]$/, '$1').toLowerCase();
  if (isIP(host) && isBlockedAddress(host, { allowLoopback: !production })) {
    throw new Error('URL targets a blocked address');
  }
  if (production && (host === 'localhost' || host.endsWith('.localhost'))) {
    throw new Error('URL targets a blocked address');
  }
  return url;
}

export async function guardedGet(input: {
  url: string;
  headers?: Record<string, string>;
  production: boolean;
  timeoutMs?: number;
  maxBytes: number;
  resolve?: HostResolver;
}): Promise<GuardedResponse> {
  const url = parseOutboundUrl(input.url, input.production);
  const send = url.protocol === 'https:' ? httpsRequest : httpRequest;

  const timeoutMs = input.timeoutMs ?? 10_000;

  return new Promise((resolve, reject) => {
    const fail = (error: Error) => {
      clearTimeout(deadline);
      reject(error);
    };
    const req = send(
      {
        protocol: url.protocol,
        hostname: url.hostname.replace(/^\[(.*)\]$/, '$1'),
        port: url.port || undefined,
        path: `${url.pathname}${url.search}`,
        method: 'GET',
        headers: input.headers,
        // A 402 offering many options can exceed Node's 16 KB default.
        maxHeaderSize: 65_536,
        lookup: guardedLookup(
          input.resolve ?? defaultResolver,
          !input.production,
        ),
        timeout: timeoutMs,
      },
      (response) => {
        const chunks: Buffer[] = [];
        let size = 0;
        const headers: Record<string, string> = {};
        for (const [key, value] of Object.entries(response.headers)) {
          if (typeof value === 'string') headers[key] = value;
        }
        const done = (truncated: boolean) => {
          clearTimeout(deadline);
          resolve({
            status: response.statusCode ?? 0,
            headers,
            body: Buffer.concat(chunks).subarray(0, input.maxBytes),
            truncated,
          });
        };
        response.on('data', (chunk: Buffer) => {
          chunks.push(chunk);
          size += chunk.length;
          if (size > input.maxBytes) {
            done(true);
            req.destroy();
          }
        });
        response.on('end', () => done(false));
        response.on('error', fail);
      },
    );
    // `timeout` above only measures silence; a slow trickle needs a total limit.
    const deadline = setTimeout(
      () => req.destroy(new Error('Request timed out')),
      timeoutMs,
    );
    req.on('timeout', () => req.destroy(new Error('Request timed out')));
    req.on('error', fail);
    req.end();
  });
}
