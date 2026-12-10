import { DisabledInviteNotifier } from './disabled-invite-notifier';
import { inviteSignInUrl, sanitizeWorkspaceName } from './invite-email-content';

describe('DisabledInviteNotifier', () => {
  it('skips without sending anything', async () => {
    await expect(new DisabledInviteNotifier().send()).resolves.toBe('skipped');
  });
});

describe('sanitizeWorkspaceName', () => {
  it('caps very long workspace names', () => {
    expect(sanitizeWorkspaceName('x'.repeat(500))).toHaveLength(80);
  });
});

describe('inviteSignInUrl', () => {
  it('links to console login with the Invite-first next path', () => {
    const url = new URL(inviteSignInUrl('https://console.example.com/'));
    expect(url.origin + url.pathname).toBe('https://console.example.com/login');
    expect(url.searchParams.get('next')).toBe('/overview?invited=1');
  });

  it('keeps a path prefix on the console base URL', () => {
    expect(inviteSignInUrl(' https://example.com/console// ')).toBe(
      'https://example.com/console/login?next=%2Foverview%3Finvited%3D1',
    );
  });
});
