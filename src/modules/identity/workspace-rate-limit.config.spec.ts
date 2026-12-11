import type { ExecutionContext } from '@nestjs/common';
import type { ThrottlerOptions } from '@nestjs/throttler';
import {
  DEFAULT_READS_PER_MINUTE,
  DEFAULT_WRITES_PER_MINUTE,
  rateLimitClass,
  workspaceRateLimitOptions,
} from './workspace-rate-limit.config';

function contextFor(method: unknown): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => ({ method }) }),
  } as unknown as ExecutionContext;
}

function onlyThrottler(env: Parameters<typeof workspaceRateLimitOptions>[0]) {
  const options = workspaceRateLimitOptions(env);
  if (Array.isArray(options)) throw new Error('expected the object form');
  expect(options.throttlers).toHaveLength(1);
  return options.throttlers[0] as ThrottlerOptions & {
    limit: (context: ExecutionContext) => number;
  };
}

describe('rateLimitClass', () => {
  it.each(['GET', 'HEAD', 'OPTIONS', 'get'])('treats %s as a read', (m) => {
    expect(rateLimitClass(contextFor(m))).toBe('reads');
  });

  it.each(['POST', 'PUT', 'PATCH', 'DELETE', 'PROPFIND', undefined, 42])(
    'treats %s as a write, the stricter limit',
    (m) => {
      expect(rateLimitClass(contextFor(m))).toBe('writes');
    },
  );
});

describe('workspaceRateLimitOptions', () => {
  it('defaults to 600 reads and 60 writes a minute', () => {
    const throttler = onlyThrottler({});
    expect(DEFAULT_READS_PER_MINUTE).toBe(600);
    expect(DEFAULT_WRITES_PER_MINUTE).toBe(60);
    expect(throttler.ttl).toBe(60_000);
    expect(throttler.limit(contextFor('GET'))).toBe(600);
    expect(throttler.limit(contextFor('POST'))).toBe(60);
  });

  it('keeps the unnamed throttler so headers stay Retry-After and X-RateLimit-*', () => {
    expect(onlyThrottler({}).name).toBeUndefined();
  });

  it('treats blank values as unset', () => {
    const throttler = onlyThrottler({
      readsPerMinute: ' ',
      writesPerMinute: '',
    });
    expect(throttler.limit(contextFor('GET'))).toBe(600);
    expect(throttler.limit(contextFor('POST'))).toBe(60);
  });

  it('uses configured limits', () => {
    const throttler = onlyThrottler({
      readsPerMinute: '1200',
      writesPerMinute: '30',
    });
    expect(throttler.limit(contextFor('GET'))).toBe(1200);
    expect(throttler.limit(contextFor('DELETE'))).toBe(30);
  });

  it.each(['0', '-5', '1.5', 'abc', '100001'])(
    'rejects limit %s instead of guessing',
    (value) => {
      expect(() =>
        workspaceRateLimitOptions({ writesPerMinute: value }),
      ).toThrow(
        'RATE_LIMIT_WRITES_PER_MINUTE must be a whole number from 1 to 100000',
      );
    },
  );
});
