import {
  MailgunInviteNotifier,
  type MailgunInviteNotifierOptions,
} from './mailgun-invite-notifier';

const invite = {
  to: 'ada@example.com',
  workspaceName: 'Northwind',
  roleLabel: 'developer',
};

type Call = { url: string; init: RequestInit };

function build(
  overrides: Partial<MailgunInviteNotifierOptions>,
  respond: () => Promise<Response> = () =>
    Promise.resolve(new Response('{"id":"<m@x>"}', { status: 200 })),
) {
  const calls: Call[] = [];
  const fetchFn = ((url: string, init: RequestInit) => {
    calls.push({ url: String(url), init });
    return respond();
  }) as typeof fetch;
  const notifier = new MailgunInviteNotifier({
    region: 'us',
    domain: 'mg.example.com',
    apiKey: 'key-test-123',
    from: 'Aegora <invites@mg.example.com>',
    signInUrl: 'https://console.example.com/login',
    fetchFn,
    ...overrides,
  });
  return { notifier, calls };
}

describe('MailgunInviteNotifier', () => {
  it('posts a fixed-subject plain-text invite to the regional Messages endpoint', async () => {
    const { notifier, calls } = build({});

    await expect(notifier.send(invite)).resolves.toBe('sent');

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(
      'https://api.mailgun.net/v3/mg.example.com/messages',
    );
    expect(calls[0].init.method).toBe('POST');
    const form = calls[0].init.body as URLSearchParams;
    expect(form.get('from')).toBe('Aegora <invites@mg.example.com>');
    expect(form.get('to')).toBe('ada@example.com');
    expect(form.get('subject')).toBe(
      "You've been invited to a workspace on Aegora",
    );
    expect(form.get('text')).toContain('"Northwind"');
    expect(form.get('text')).toContain('as developer');
    expect(form.get('text')).toContain('https://console.example.com/login');
  });

  it('authenticates with HTTP Basic auth using the "api" user', async () => {
    const { notifier, calls } = build({});
    await notifier.send(invite);
    const expected = `Basic ${Buffer.from('api:key-test-123').toString('base64')}`;
    expect(
      (calls[0].init.headers as Record<string, string>).Authorization,
    ).toBe(expected);
  });

  it('uses the EU host when the region is eu', async () => {
    const { notifier, calls } = build({ region: 'eu' });
    await notifier.send(invite);
    expect(calls[0].url).toBe(
      'https://api.eu.mailgun.net/v3/mg.example.com/messages',
    );
  });

  it('keeps owner-controlled workspace names out of the subject', async () => {
    const { notifier, calls } = build({});
    await notifier.send({
      ...invite,
      workspaceName: 'Evil\r\nBcc: x@evil.test',
    });
    const form = calls[0].init.body as URLSearchParams;
    expect(form.get('subject')).not.toContain('Evil');
    expect(form.get('text')).toContain('"Evil Bcc: x@evil.test"');
  });

  it('returns failed on a non-2xx response without throwing', async () => {
    const { notifier } = build({}, () =>
      Promise.resolve(new Response('forbidden', { status: 401 })),
    );
    await expect(notifier.send(invite)).resolves.toBe('failed');
  });

  it('returns failed when the request throws (network error or timeout)', async () => {
    const { notifier } = build({}, () =>
      Promise.reject(new TypeError('fetch failed')),
    );
    await expect(notifier.send(invite)).resolves.toBe('failed');
  });
});
