import { MailgunApprovalNotifier } from './mailgun-approval-notifier';

const email = {
  to: 'owner@example.com',
  agentName: 'Research agent',
  amountBaseUnits: '150000',
  asset: 'USDC',
  network: 'eip155:84532',
  providerId: 'prov_1',
  expiresAt: new Date('2026-12-13T13:00:00.000Z'),
};

function build(fetchFn: typeof fetch) {
  return new MailgunApprovalNotifier({
    region: 'eu',
    domain: 'mg.example.com',
    apiKey: 'test-key',
    from: 'Aegora <no-reply@mg.example.com>',
    approvalsUrl: 'https://console.example.com/approvals',
    fetchFn,
  });
}

describe('MailgunApprovalNotifier', () => {
  it('posts one message to the fixed Mailgun host', async () => {
    const calls: [string, RequestInit][] = [];
    const notifier = build((url, init) => {
      calls.push([url as string, init!]);
      return Promise.resolve(new Response(null, { status: 200 }));
    });

    await expect(notifier.send(email)).resolves.toBe('sent');

    const [url, init] = calls[0];
    expect(url).toBe('https://api.eu.mailgun.net/v3/mg.example.com/messages');
    const body = init.body as FormData;
    expect(body.get('to')).toBe('owner@example.com');
    expect(body.get('text')).toContain('0.15 USDC');
  });

  it('reports a rejected or failed send instead of throwing', async () => {
    const rejected = build(() =>
      Promise.resolve(new Response(null, { status: 401 })),
    );
    const offline = build(() => Promise.reject(new TypeError('offline')));

    await expect(rejected.send(email)).resolves.toBe('failed');
    await expect(offline.send(email)).resolves.toBe('failed');
  });
});
