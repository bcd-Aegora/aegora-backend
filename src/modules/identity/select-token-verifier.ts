import type { TokenVerifier } from './token-verifier.port';

/**
 * Production always uses OIDC. Dev bearer is only for local/test when JWT_ISSUER is empty.
 */
export function selectTokenVerifier(input: {
  nodeEnv: string | undefined;
  jwtIssuer: string | undefined;
  oidc: TokenVerifier;
  dev: TokenVerifier;
}): TokenVerifier {
  const nodeEnv = input.nodeEnv ?? 'development';
  const issuer = input.jwtIssuer?.trim() ?? '';
  if (nodeEnv === 'production' || issuer.length > 0) {
    return input.oidc;
  }
  return input.dev;
}
