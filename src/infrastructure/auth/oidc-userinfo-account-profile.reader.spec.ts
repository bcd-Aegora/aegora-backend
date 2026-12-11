import type { ConfigService } from '@nestjs/config';
import { ErrorCodes } from '../../app/errors/error-codes';
import {
  OidcUserinfoAccountProfileReader,
  PROFILE_CACHE_TTL_MS,
  profileFromUserinfo,
} from './oidc-userinfo-account-profile.reader';

const ISSUER = 'https://tenant.example.com/';
const DISCOVERY_URL = `${ISSUER}.well-known/openid-configuration`;
const USERINFO_URL = 'https://tenant.example.com/userinfo';

describe('profileFromUserinfo', () => {
  it('reports a verified email only when email_verified is exactly true', () => {
    expect(
      profileFromUserinfo(
        { sub: 's1', email: 'a@x.com', email_verified: true },
        's1',
      ),
    ).toEqual({ email: 'a@x.com', emailVerified: true });
    expect(
      profileFromUserinfo(
        { sub: 's1', email: 'a@x.com', email_verified: 'true' },
        's1',
      ),
    ).toEqual({ email: 'a@x.com', emailVerified: false });
    expect(profileFromUserinfo({ sub: 's1', email: 'a@x.com' }, 's1')).toEqual({
      email: 'a@x.com',
      emailVerified: false,
    });
  });

  it('is never verified without an email', () => {
    expect(
      profileFromUserinfo({ sub: 's1', email_verified: true }, 's1'),
    ).toEqual({ email: null, emailVerified: false });
  });

  it('refuses a response about another subject', () => {
    expect(
      profileFromUserinfo(
        { sub: 'someone-else', email: 'a@x.com', email_verified: true },
        's1',
      ),
    ).toBe('subject_mismatch');
  });

  it('refuses a response that is not a JSON object', () => {
    expect(profileFromUserinfo(null, 's1')).toBe('invalid_response');
    expect(profileFromUserinfo(['s1'], 's1')).toBe('invalid_response');
  });
});

describe('OidcUserinfoAccountProfileReader', () => {
  let fetchMock: jest.SpyInstance;
  let userinfoResponse: () => Response;
  let now: number;

  const reader = () =>
    new OidcUserinfoAccountProfileReader({
      get: (key: string) => (key === 'JWT_ISSUER' ? ISSUER : undefined),
    } as unknown as ConfigService);

  beforeEach(() => {
    now = 1_000_000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    userinfoResponse = () =>
      json({ sub: 's1', email: 'a@x.com', email_verified: true });
    fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation((input: string | URL | Request) => {
        const url = String(input instanceof Request ? input.url : input);
        if (url === DISCOVERY_URL) {
          return Promise.resolve(json({ userinfo_endpoint: USERINFO_URL }));
        }
        if (url === USERINFO_URL) {
          return Promise.resolve(userinfoResponse());
        }
        return Promise.reject(new Error(`unexpected fetch ${url}`));
      });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("calls the discovered userinfo endpoint with the caller's own token", async () => {
    const profile = await reader().read({ subject: 's1', bearerToken: 'at-1' });

    expect(profile).toEqual({ email: 'a@x.com', emailVerified: true });
    const userinfoCall = fetchMock.mock.calls.find(
      ([url]) => String(url) === USERINFO_URL,
    ) as [URL, RequestInit];
    expect(userinfoCall[1].headers).toMatchObject({
      authorization: 'Bearer at-1',
    });
  });

  it('reuses an answer within the cache window, then asks again', async () => {
    const subject = reader();
    await subject.read({ subject: 's1', bearerToken: 'at-1' });
    await subject.read({ subject: 's1', bearerToken: 'at-1' });
    expect(userinfoCalls()).toBe(1);

    now += PROFILE_CACHE_TTL_MS + 1;
    await subject.read({ subject: 's1', bearerToken: 'at-1' });
    expect(userinfoCalls()).toBe(2);
  });

  it('shares one IdP call between concurrent requests for the same person', async () => {
    const subject = reader();
    await Promise.all([
      subject.read({ subject: 's1', bearerToken: 'at-1' }),
      subject.read({ subject: 's1', bearerToken: 'at-1' }),
    ]);
    expect(userinfoCalls()).toBe(1);
  });

  it.each([
    ['token rejected', () => new Response('', { status: 401 })],
    ['rate limited', () => new Response('', { status: 429 })],
    ['server error', () => new Response('', { status: 500 })],
    ['not JSON', () => new Response('<html>', { status: 200 })],
    [
      'another subject',
      () => json({ sub: 'other', email: 'a@x.com', email_verified: true }),
    ],
  ])('fails closed with a retryable 503 when %s', async (_case, response) => {
    userinfoResponse = response;

    await expect(
      reader().read({ subject: 's1', bearerToken: 'at-1' }),
    ).rejects.toMatchObject({
      code: ErrorCodes.IDENTITY_PROVIDER_UNAVAILABLE,
      httpStatus: 503,
    });
  });

  it('does not cache a failure', async () => {
    const subject = reader();
    userinfoResponse = () => new Response('', { status: 429 });
    await expect(
      subject.read({ subject: 's1', bearerToken: 'at-1' }),
    ).rejects.toBeDefined();

    userinfoResponse = () =>
      json({ sub: 's1', email: 'a@x.com', email_verified: true });
    await expect(
      subject.read({ subject: 's1', bearerToken: 'at-1' }),
    ).resolves.toEqual({ email: 'a@x.com', emailVerified: true });
  });

  it('fails closed when discovery has no userinfo endpoint', async () => {
    fetchMock.mockImplementation(() => Promise.resolve(json({})));

    await expect(
      reader().read({ subject: 's1', bearerToken: 'at-1' }),
    ).rejects.toMatchObject({
      code: ErrorCodes.IDENTITY_PROVIDER_UNAVAILABLE,
    });
  });

  function userinfoCalls(): number {
    return fetchMock.mock.calls.filter(([url]) => String(url) === USERINFO_URL)
      .length;
  }
});

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}
