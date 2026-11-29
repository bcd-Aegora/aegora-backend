import { selectTokenVerifier } from './select-token-verifier';
import type { TokenVerifier } from './token-verifier.port';

describe('selectTokenVerifier', () => {
  const oidc = { verify: jest.fn() } as unknown as TokenVerifier;
  const dev = { verify: jest.fn() } as unknown as TokenVerifier;

  it('uses OIDC in production even when JWT_ISSUER is empty', () => {
    expect(
      selectTokenVerifier({
        nodeEnv: 'production',
        jwtIssuer: undefined,
        oidc,
        dev,
      }),
    ).toBe(oidc);
  });

  it('uses OIDC when JWT_ISSUER is set outside production', () => {
    expect(
      selectTokenVerifier({
        nodeEnv: 'development',
        jwtIssuer: 'https://issuer.example',
        oidc,
        dev,
      }),
    ).toBe(oidc);
  });

  it('uses the local Bearer-dev verifier only when issuer is unset outside production', () => {
    expect(
      selectTokenVerifier({
        nodeEnv: 'development',
        jwtIssuer: '',
        oidc,
        dev,
      }),
    ).toBe(dev);
  });
});
