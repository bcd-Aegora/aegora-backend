export type AccessTokenClaims = {
  subject: string;
  workspaceId?: string;
  /**
   * IdP-verified email (`email_verified === true`) only; undefined otherwise.
   * Used to bind pending email invites, so it must never carry an unverified address.
   */
  email?: string;
};
