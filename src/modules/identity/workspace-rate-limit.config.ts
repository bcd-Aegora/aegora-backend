import type { ExecutionContext } from '@nestjs/common';
import type { ThrottlerModuleOptions } from '@nestjs/throttler';

/** Reads per minute per workspace when RATE_LIMIT_READS_PER_MINUTE is unset. */
export const DEFAULT_READS_PER_MINUTE = 600;
/** Writes per minute per workspace when RATE_LIMIT_WRITES_PER_MINUTE is unset. */
export const DEFAULT_WRITES_PER_MINUTE = 60;

const WINDOW_MS = 60_000;
/** 1 to 100000. validateEnv applies the same range at startup. */
const RATE_LIMIT_PATTERN = /^(100000|[1-9][0-9]{0,4})$/;
const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export type RateLimitClass = 'reads' | 'writes';

/**
 * Reads and writes have separate allowances, so browsing the console cannot
 * use up the allowance that preflight, settle and approvals depend on. Any
 * method that is not a known read counts as a write, the stricter limit.
 */
export function rateLimitClass(context: ExecutionContext): RateLimitClass {
  const method = context
    .switchToHttp()
    .getRequest<{ method?: unknown }>().method;
  return typeof method === 'string' && READ_METHODS.has(method.toUpperCase())
    ? 'reads'
    : 'writes';
}

/**
 * One throttler whose limit depends on the request class. A single unnamed
 * throttler keeps the standard Retry-After and X-RateLimit-* headers; named
 * throttlers would suffix them (Retry-After-reads). WorkspaceRateLimitGuard
 * puts the class in the bucket key so the two allowances never share a count.
 */
export function workspaceRateLimitOptions(env: {
  readsPerMinute?: string;
  writesPerMinute?: string;
}): ThrottlerModuleOptions {
  const limits: Record<RateLimitClass, number> = {
    reads: parseLimit(
      env.readsPerMinute,
      DEFAULT_READS_PER_MINUTE,
      'RATE_LIMIT_READS_PER_MINUTE',
    ),
    writes: parseLimit(
      env.writesPerMinute,
      DEFAULT_WRITES_PER_MINUTE,
      'RATE_LIMIT_WRITES_PER_MINUTE',
    ),
  };
  return {
    throttlers: [
      {
        ttl: WINDOW_MS,
        limit: (context) => limits[rateLimitClass(context)],
      },
    ],
  };
}

/** validateEnv checks the same rule at startup; this guards direct callers. */
function parseLimit(
  raw: string | undefined,
  fallback: number,
  name: string,
): number {
  const value = raw?.trim();
  if (!value) return fallback;
  if (!RATE_LIMIT_PATTERN.test(value)) {
    throw new Error(`${name} must be a whole number from 1 to 100000`);
  }
  return Number(value);
}
