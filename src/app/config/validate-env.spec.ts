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

  it('rejects an unknown environment name', () => {
    expect(() => validateEnv({ NODE_ENV: 'staging' })).toThrow(
      /Invalid environment/,
    );
  });
});
