import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';
import type {
  AccountProfile,
  AccountProfileReader,
} from '../../modules/identity/ports/account-profile.port';
import { fetchOidcDiscovery } from './oidc-discovery';

/**
 * How long one person's userinfo answer is reused. Auth0 limits /userinfo per
 * user (Enterprise: burst 10, then 5 per minute), so a console polling
 * `GET /v1/me` must not reach the IdP on every call. 15s keeps it to 4 calls a
 * minute and still notices a fresh verification quickly.
 */
export const PROFILE_CACHE_TTL_MS = 15_000;
const PROFILE_CACHE_MAX_ENTRIES = 10_000;
const USERINFO_TIMEOUT_MS = 5_000;

export type FailureReason =
  | 'not_configured'
  | 'discovery_failed'
  | 'request_failed'
  | 'token_rejected'
  | 'rate_limited'
  | 'bad_status'
  | 'invalid_response'
  | 'subject_mismatch';

const FAILURE_HINTS: Record<FailureReason, string> = {
  not_configured: 'JWT_ISSUER is not set',
  discovery_failed: 'the discovery document has no usable userinfo_endpoint',
  request_failed: 'the userinfo request failed or timed out',
  token_rejected:
    'userinfo rejected the access token: the console must request the openid scope and the API must sign with RS256',
  rate_limited: 'the IdP rate-limited userinfo for this user',
  bad_status: 'userinfo answered with an unexpected status',
  invalid_response: 'userinfo returned something other than a JSON object',
  subject_mismatch:
    'userinfo described a different subject than the access token',
};

/**
 * Map an OIDC userinfo response to the profile the app trusts.
 *
 * OIDC Core 5.3.2: the userinfo `sub` must equal the token's subject, or the
 * response must not be used. `emailVerified` is true only with a string email
 * and `email_verified === true`, so it fails closed.
 */
export function profileFromUserinfo(
  body: unknown,
  expectedSubject: string,
): AccountProfile | FailureReason {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return 'invalid_response';
  }
  const record = body as Record<string, unknown>;
  if (record.sub !== expectedSubject) {
    return 'subject_mismatch';
  }
  const email =
    typeof record.email === 'string' && record.email.trim()
      ? record.email.trim()
      : null;
  return {
    email,
    emailVerified: email !== null && record.email_verified === true,
  };
}

/**
 * Reads the caller's live account from the IdP's OIDC userinfo endpoint,
 * using the caller's own access token. The access token's `email_verified`
 * is frozen when it is issued, so this is how the API learns that someone
 * verified their email after signing in.
 */
@Injectable()
export class OidcUserinfoAccountProfileReader implements AccountProfileReader {
  private readonly logger = new Logger(OidcUserinfoAccountProfileReader.name);
  private endpoint: { issuer: string; url: URL } | undefined;
  private readonly cache = new Map<
    string,
    { profile: AccountProfile; expiresAt: number }
  >();
  private readonly inFlight = new Map<string, Promise<AccountProfile>>();

  constructor(private readonly config: ConfigService) {}

  async read(input: {
    subject: string;
    bearerToken: string;
  }): Promise<AccountProfile> {
    const cached = this.cache.get(input.subject);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.profile;
    }

    // One IdP call per person at a time; concurrent callers share it.
    const pending = this.inFlight.get(input.subject);
    if (pending) {
      return pending;
    }
    const lookup = this.fetchProfile(input)
      .then((profile) => {
        this.remember(input.subject, profile);
        return profile;
      })
      .finally(() => {
        this.inFlight.delete(input.subject);
      });
    this.inFlight.set(input.subject, lookup);
    return lookup;
  }

  private async fetchProfile(input: {
    subject: string;
    bearerToken: string;
  }): Promise<AccountProfile> {
    const url = await this.userinfoUrl();

    let response: Response;
    try {
      response = await fetch(url, {
        headers: {
          authorization: `Bearer ${input.bearerToken}`,
          accept: 'application/json',
        },
        signal: AbortSignal.timeout(USERINFO_TIMEOUT_MS),
      });
    } catch {
      throw this.unavailable('request_failed');
    }

    if (response.status === 401 || response.status === 403) {
      throw this.unavailable('token_rejected');
    }
    if (response.status === 429) {
      throw this.unavailable('rate_limited');
    }
    if (!response.ok) {
      throw this.unavailable('bad_status', response.status);
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw this.unavailable('invalid_response');
    }

    const result = profileFromUserinfo(body, input.subject);
    if (typeof result === 'string') {
      throw this.unavailable(result);
    }
    return result;
  }

  private async userinfoUrl(): Promise<URL> {
    const issuer = this.config.get<string>('JWT_ISSUER')?.trim();
    if (!issuer) {
      throw this.unavailable('not_configured');
    }
    if (this.endpoint?.issuer === issuer) {
      return this.endpoint.url;
    }

    let url: URL;
    try {
      const document = await fetchOidcDiscovery(issuer);
      if (typeof document.userinfo_endpoint !== 'string') {
        throw new Error('missing userinfo_endpoint');
      }
      url = new URL(document.userinfo_endpoint);
    } catch {
      throw this.unavailable('discovery_failed');
    }
    this.endpoint = { issuer, url };
    return url;
  }

  private remember(subject: string, profile: AccountProfile): void {
    const now = Date.now();
    if (this.cache.size >= PROFILE_CACHE_MAX_ENTRIES) {
      for (const [key, entry] of this.cache) {
        if (entry.expiresAt <= now) this.cache.delete(key);
      }
      // Still full: drop the oldest entry (Map keeps insertion order).
      if (this.cache.size >= PROFILE_CACHE_MAX_ENTRIES) {
        const oldest = this.cache.keys().next().value;
        if (oldest !== undefined) this.cache.delete(oldest);
      }
    }
    this.cache.delete(subject);
    this.cache.set(subject, {
      profile,
      expiresAt: now + PROFILE_CACHE_TTL_MS,
    });
  }

  /** Log why (never the token), and fail closed with a retryable 503. */
  private unavailable(reason: FailureReason, status?: number): AppError {
    this.logger.warn(
      `Account profile lookup failed (${reason}${
        status === undefined ? '' : ` ${status}`
      }): ${FAILURE_HINTS[reason]}`,
    );
    return new AppError(
      ErrorCodes.IDENTITY_PROVIDER_UNAVAILABLE,
      'Could not confirm your account with the identity provider. Try again in a moment.',
      503,
    );
  }
}
