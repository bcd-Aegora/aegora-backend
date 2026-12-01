export type AccessTokenClaims = {
  subject: string;
  workspaceId?: string;
  /** Present when the access token carries an email claim (used to bind pending members). */
  email?: string;
};
