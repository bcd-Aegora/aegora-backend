import type { JWTPayload } from 'jose';
import type { AccessTokenClaims } from '../../modules/identity/access-token-claims';

/**
 * Map a signature-verified JWT payload to the claims the app trusts.
 *
 * `email` is only exposed when the IdP asserts `email_verified === true`.
 * Pending workspace invites are bound to a subject by email on login, so an
 * unverified email (e.g. a self-registered address the user does not own)
 * must never reach that path. Fails closed: missing, false or non-boolean
 * `email_verified` drops the email.
 */
export function accessTokenClaimsFromPayload(
  payload: JWTPayload,
): AccessTokenClaims {
  if (!payload.sub) {
    throw new Error('Token subject is missing');
  }

  const workspaceClaim = payload.workspace_id;
  const emailClaim = payload.email;
  const emailVerified = payload.email_verified === true;

  return {
    subject: payload.sub,
    workspaceId:
      typeof workspaceClaim === 'string' ? workspaceClaim : undefined,
    email:
      emailVerified && typeof emailClaim === 'string' ? emailClaim : undefined,
  };
}
