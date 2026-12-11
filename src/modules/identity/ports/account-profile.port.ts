export const ACCOUNT_PROFILE_READER = Symbol('ACCOUNT_PROFILE_READER');

/**
 * The signed-in person's account as the identity provider sees it right now.
 *
 * `emailVerified` is true only when the IdP asserts the address is verified.
 * Only then may `email` bind pending workspace invites.
 */
export type AccountProfile = {
  email: string | null;
  emailVerified: boolean;
};

export interface AccountProfileReader {
  /**
   * Read the caller's live profile. Throws `AppError`
   * `IDENTITY_PROVIDER_UNAVAILABLE` (503) when the IdP cannot answer, so an
   * outage is never mistaken for "not verified".
   */
  read(input: {
    subject: string;
    bearerToken: string;
  }): Promise<AccountProfile>;
}
