import type { SendEmailCommand } from '@aws-sdk/client-sesv2';
import { DisabledInviteNotifier } from './disabled-invite-notifier';
import { sanitizeWorkspaceName } from './invite-email-content';
import { SesInviteNotifier } from './ses-invite-notifier';

const invite = {
  to: 'ada@example.com',
  workspaceName: 'Northwind',
  roleLabel: 'developer',
};

function build(send: (command: SendEmailCommand) => Promise<unknown>) {
  return new SesInviteNotifier({
    from: 'invites@example.com',
    signInUrl: 'https://console.example.com/login',
    client: { send },
  });
}

describe('SesInviteNotifier', () => {
  it('sends a fixed-subject plain-text invite with the sign-in link', async () => {
    const commands: SendEmailCommand[] = [];
    const notifier = build((command) => {
      commands.push(command);
      return Promise.resolve({});
    });

    await expect(notifier.send(invite)).resolves.toBe('sent');

    const input = commands[0].input;
    expect(input.FromEmailAddress).toBe('invites@example.com');
    expect(input.Destination?.ToAddresses).toEqual(['ada@example.com']);
    expect(input.Content?.Simple?.Subject?.Data).toBe(
      "You've been invited to a workspace on Aegora",
    );
    const body = input.Content?.Simple?.Body?.Text?.Data ?? '';
    expect(body).toContain('"Northwind"');
    expect(body).toContain('as developer');
    expect(body).toContain('https://console.example.com/login');
  });

  it('keeps owner-controlled workspace names out of the subject and strips control chars', async () => {
    const commands: SendEmailCommand[] = [];
    const notifier = build((command) => {
      commands.push(command);
      return Promise.resolve({});
    });
    await notifier.send({
      ...invite,
      workspaceName: 'Evil\r\nBcc: x@evil.test',
    });
    const input = commands[0].input;
    expect(input.Content?.Simple?.Subject?.Data).not.toContain('Evil');
    expect(input.Content?.Simple?.Body?.Text?.Data).toContain(
      '"Evil Bcc: x@evil.test"',
    );
  });

  it('returns failed (never throws) when SES errors', async () => {
    const notifier = build(() => Promise.reject(new Error('MessageRejected')));
    await expect(notifier.send(invite)).resolves.toBe('failed');
  });

  it('caps very long workspace names', () => {
    expect(sanitizeWorkspaceName('x'.repeat(500))).toHaveLength(80);
  });
});

describe('DisabledInviteNotifier', () => {
  it('skips without sending anything', async () => {
    await expect(new DisabledInviteNotifier().send()).resolves.toBe('skipped');
  });
});
