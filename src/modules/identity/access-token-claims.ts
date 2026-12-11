export type AccessTokenClaims = {
  subject: string;
  workspaceId?: string;
  /**
   * IdP-verified email (`email_verified === true`) only; undefined otherwise.
   * Used to bind pending email invites, so it must never carry an unverified address.
   */
  email?: string;
  /**
   * Present only when the caller authenticated with an API key. `subject` is
   * then `apikey:<id>`, and `agentId` is the key's agent binding, if any.
   */
  apiKey?: { id: string; agentId: string | null };
};
