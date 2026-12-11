/**
 * Production always uses OIDC. Dev bearer is only for local/test when JWT_ISSUER is empty.
 *
 * Every identity adapter pair (token verifier, account profile reader) goes
 * through this one rule, so a dev adapter can never run beside real OIDC tokens.
 */
export function selectIdentityAdapter<T>(input: {
  nodeEnv: string | undefined;
  jwtIssuer: string | undefined;
  oidc: T;
  dev: T;
}): T {
  const nodeEnv = input.nodeEnv ?? 'development';
  const issuer = input.jwtIssuer?.trim() ?? '';
  if (nodeEnv === 'production' || issuer.length > 0) {
    return input.oidc;
  }
  return input.dev;
}

/** Kept for existing callers; same rule as `selectIdentityAdapter`. */
export const selectTokenVerifier = selectIdentityAdapter;
