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

  it('rejects an unknown environment name', () => {
    expect(() => validateEnv({ NODE_ENV: 'staging' })).toThrow(
      /Invalid environment/,
    );
  });
});
