import { DisabledInviteNotifier } from './disabled-invite-notifier';
import {
  INVITE_LOGO_FILENAME,
  buildInviteHtml,
  escapeHtml,
  inviteSignInUrl,
  sanitizeWorkspaceName,
} from './invite-email-content';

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

describe('escapeHtml', () => {
  it('escapes the five HTML-significant characters', () => {
    expect(escapeHtml(`<a href="x" onclick='y'>&</a>`)).toBe(
      '&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;&lt;/a&gt;',
    );
  });
});

describe('buildInviteHtml', () => {
  const invite = {
    to: 'ada@example.com',
    workspaceName: 'Northwind',
    roleLabel: 'Developer',
  };
  const signInUrl =
    'https://console.example.com/login?next=%2Foverview%3Finvited%3D1';

  it('is a complete HTML document with the workspace, role and accept button', () => {
    const html = buildInviteHtml(invite, signInUrl);
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(html).toContain('Northwind');
    expect(html).toContain('Developer');
    expect(html).toContain('Accept invite');
    expect(html).toContain(`href="${signInUrl}"`);
  });

  it('shows the inline brand logo by content id', () => {
    expect(buildInviteHtml(invite, signInUrl)).toContain(
      `src="cid:${INVITE_LOGO_FILENAME}"`,
    );
  });

  it('uses the Aegora brand colours', () => {
    const html = buildInviteHtml(invite, signInUrl);
    expect(html).toContain('#192B78'); // indigo button
    expect(html).toContain('#E5EFFF'); // ice background
    expect(html).toContain('#121F5C'); // ink text
  });

  it('escapes an owner-controlled workspace name so it cannot inject markup', () => {
    const html = buildInviteHtml(
      {
        ...invite,
        workspaceName: '<img src=x onerror=alert(1)> & "Co"',
      },
      signInUrl,
    );
    expect(html).not.toContain('<img src=x');
    expect(html).toContain(
      '&lt;img src=x onerror=alert(1)&gt; &amp; &quot;Co&quot;',
    );
  });

  it('escapes the sign-in URL inside the href attribute', () => {
    const html = buildInviteHtml(
      invite,
      'https://c.example.com/login?a=1&b="2"',
    );
    expect(html).toContain(
      'href="https://c.example.com/login?a=1&amp;b=&quot;2&quot;"',
    );
  });

  it('tells the invitee to sign in with this email address and that ignoring is safe', () => {
    const html = buildInviteHtml(invite, signInUrl);
    expect(html).toContain('ada@example.com');
    expect(html).toMatch(/ignore this email/i);
  });
});
