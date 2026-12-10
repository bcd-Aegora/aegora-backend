import { validateEnv } from './validate-env';

describe('validateEnv', () => {
  it('defaults the environment to development', () => {
    expect(validateEnv({}).NODE_ENV).toBe('development');
  });

  it('requires the financial runtime settings in production', () => {
    expect(() => validateEnv({ NODE_ENV: 'production' })).toThrow(
      /DATABASE_URL/,
    );
  });

  it('requires JWT issuer and audience in production (no Bearer-dev)', () => {
    expect(() =>
      validateEnv({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://aegora:aegora@localhost:5434/aegora',
        REDIS_URL: 'redis://localhost:6379',
      }),
    ).toThrow(/JWT_ISSUER/);
  });

  it('accepts a complete production env', () => {
    expect(
      validateEnv({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://aegora:aegora@localhost:5434/aegora',
        REDIS_URL: 'redis://localhost:6379',
        JWT_ISSUER: 'https://issuer.example',
        JWT_AUDIENCE: 'aegora-api',
      }).NODE_ENV,
    ).toBe('production');
  });

  it('keeps invite email disabled by default', () => {
    expect(validateEnv({}).INVITE_EMAIL_ADAPTER).toBe('disabled');
  });

  it('requires sender, region and console URL when invite email uses SES', () => {
    expect(() => validateEnv({ INVITE_EMAIL_ADAPTER: 'ses' })).toThrow(
      /INVITE_EMAIL_FROM, AWS_REGION, CONSOLE_BASE_URL/,
    );
    expect(() =>
      validateEnv({
        INVITE_EMAIL_ADAPTER: 'ses',
        INVITE_EMAIL_FROM: 'invites@example.com',
        AWS_REGION: 'us-east-1',
        CONSOLE_BASE_URL: 'console.example.com',
      }),
    ).toThrow(/CONSOLE_BASE_URL must start with/);
    expect(
      validateEnv({
        INVITE_EMAIL_ADAPTER: 'ses',
        INVITE_EMAIL_FROM: 'invites@example.com',
        AWS_REGION: 'us-east-1',
        CONSOLE_BASE_URL: 'https://console.example.com',
      }).INVITE_EMAIL_ADAPTER,
    ).toBe('ses');
  });

  it('requires sender, API key, domain and console URL when invite email uses Mailgun', () => {
    expect(() => validateEnv({ INVITE_EMAIL_ADAPTER: 'mailgun' })).toThrow(
      /INVITE_EMAIL_FROM, MAILGUN_API_KEY, MAILGUN_DOMAIN, CONSOLE_BASE_URL/,
    );
    expect(() =>
      validateEnv({
        INVITE_EMAIL_ADAPTER: 'mailgun',
        INVITE_EMAIL_FROM: 'invites@mg.example.com',
        MAILGUN_API_KEY: 'key-test',
        MAILGUN_DOMAIN: 'mg.example.com',
        CONSOLE_BASE_URL: 'console.example.com',
      }),
    ).toThrow(/CONSOLE_BASE_URL must start with/);
    const env = validateEnv({
      INVITE_EMAIL_ADAPTER: 'mailgun',
      INVITE_EMAIL_FROM: 'invites@mg.example.com',
      MAILGUN_API_KEY: 'key-test',
      MAILGUN_DOMAIN: 'mg.example.com',
      CONSOLE_BASE_URL: 'https://console.example.com',
    });
    expect(env.INVITE_EMAIL_ADAPTER).toBe('mailgun');
    expect(env.MAILGUN_REGION).toBe('us');
  });

  it('rejects an unknown Mailgun region', () => {
    expect(() =>
      validateEnv({ INVITE_EMAIL_ADAPTER: 'mailgun', MAILGUN_REGION: 'apac' }),
    ).toThrow(/Invalid environment/);
  });

  it('does not echo the Mailgun API key in validation errors', () => {
    try {
      validateEnv({
        INVITE_EMAIL_ADAPTER: 'mailgun',
        MAILGUN_API_KEY: 'key-secret-value',
        INVITE_EMAIL_FROM: 'invites@mg.example.com',
        MAILGUN_DOMAIN: 'mg.example.com',
        CONSOLE_BASE_URL: 'ftp://nope',
      });
      throw new Error('expected validateEnv to throw');
    } catch (error) {
      expect((error as Error).message).not.toContain('key-secret-value');
    }
  });

  it('rejects an unknown invite email adapter', () => {
    expect(() => validateEnv({ INVITE_EMAIL_ADAPTER: 'smtp' })).toThrow(
      /Invalid environment/,
    );
  });

  it('rejects an unknown environment name', () => {
    expect(() => validateEnv({ NODE_ENV: 'staging' })).toThrow(
      /Invalid environment/,
    );
  });

  it.each(['rpc', 'rpc-v2'])(
    'rejects x402 with PAYMENT_MANAGER_MODE=%s, since the SpendVault is the payment',
    (mode) => {
      expect(() =>
        validateEnv({ PAYMENT_MANAGER_MODE: mode, PAYMENT_ADAPTER: 'x402' }),
      ).toThrow(
        `Invalid environment: PAYMENT_MANAGER_MODE=${mode} pays through the SpendVault and cannot be combined with PAYMENT_ADAPTER=x402`,
      );
    },
  );

  it('accepts rpc-v2 with the default stub adapter, which the SpendVault path ignores', () => {
    expect(() =>
      validateEnv({ PAYMENT_MANAGER_MODE: 'rpc-v2', PAYMENT_ADAPTER: 'stub' }),
    ).not.toThrow();
  });
});
