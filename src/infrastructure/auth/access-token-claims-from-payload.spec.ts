import { accessTokenClaimsFromPayload } from './access-token-claims-from-payload';

describe('accessTokenClaimsFromPayload', () => {
  it('maps subject and workspace_id', () => {
    expect(
      accessTokenClaimsFromPayload({ sub: 'auth0|ada', workspace_id: 'ws_1' }),
    ).toEqual({ subject: 'auth0|ada', workspaceId: 'ws_1', email: undefined });
  });

  it('keeps the email when email_verified is true', () => {
    expect(
      accessTokenClaimsFromPayload({
        sub: 'auth0|ada',
        email: 'ada@example.com',
        email_verified: true,
      }).email,
    ).toBe('ada@example.com');
  });

  it('drops the email when email_verified is false', () => {
    expect(
      accessTokenClaimsFromPayload({
        sub: 'auth0|mallory',
        email: 'victim@example.com',
        email_verified: false,
      }).email,
    ).toBeUndefined();
  });

  it('drops the email when email_verified is missing', () => {
    expect(
      accessTokenClaimsFromPayload({
        sub: 'auth0|mallory',
        email: 'victim@example.com',
      }).email,
    ).toBeUndefined();
  });

  it('drops the email when email_verified is a non-boolean truthy value', () => {
    expect(
      accessTokenClaimsFromPayload({
        sub: 'auth0|mallory',
        email: 'victim@example.com',
        email_verified: 'true',
      }).email,
    ).toBeUndefined();
  });

  it('ignores a non-string email', () => {
    expect(
      accessTokenClaimsFromPayload({
        sub: 'auth0|ada',
        email: 42,
        email_verified: true,
      }).email,
    ).toBeUndefined();
  });

  it('throws when the subject is missing', () => {
    expect(() =>
      accessTokenClaimsFromPayload({ email_verified: true }),
    ).toThrow('Token subject is missing');
  });
});
