import { ApprovalAlertsService } from './approval-alerts.service';
import type { ApprovalEmail } from './ports/approval-email.port';

const request = {
  workspaceId: 'ws_1',
  approvalId: 'apr_1',
  paymentRequestId: 'pay_1',
  agentName: 'Research agent',
  amountBaseUnits: '150000',
  asset: 'USDC',
  network: 'eip155:84532',
  providerId: 'prov_1',
  reasonCodes: ['AMOUNT_ABOVE_APPROVAL_THRESHOLD'],
  expiresAt: new Date('2026-12-13T13:00:00.000Z'),
};

function build(options: { emails?: string[]; fail?: boolean } = {}) {
  const events: unknown[][] = [];
  const sent: ApprovalEmail[] = [];
  const service = new ApprovalAlertsService(
    {
      approverEmails: () =>
        Promise.resolve(options.emails ?? ['owner@example.com']),
    },
    {
      enabled: true,
      send: (email) => {
        sent.push(email);
        return Promise.resolve(options.fail ? 'failed' : 'sent');
      },
    },
    {
      dispatchEvent: (...args) => {
        events.push(args);
        return Promise.resolve();
      },
    },
  );
  return { service, events, sent };
}

describe('ApprovalAlertsService', () => {
  it('sends approval.requested with the facts an approver needs', async () => {
    const { service, events } = build();

    await service.requested(request);

    expect(events).toEqual([
      [
        'ws_1',
        'approval.requested',
        {
          approvalId: 'apr_1',
          paymentRequestId: 'pay_1',
          agentName: 'Research agent',
          amountBaseUnits: '150000',
          asset: 'USDC',
          network: 'eip155:84532',
          providerId: 'prov_1',
          reasonCodes: ['AMOUNT_ABOVE_APPROVAL_THRESHOLD'],
          expiresAt: '2026-12-13T13:00:00.000Z',
        },
      ],
    ]);
  });

  it('emails each approver separately', async () => {
    const { service, sent } = build({
      emails: ['a@example.com', 'b@example.com'],
    });

    await service.requested(request);

    expect(sent.map((email) => email.to)).toEqual([
      'a@example.com',
      'b@example.com',
    ]);
  });

  it('stops emailing a workspace after 20 alerts in an hour, but keeps the webhook', async () => {
    const { service, events, sent } = build();

    for (let i = 0; i < 21; i += 1) await service.requested(request);

    expect(sent).toHaveLength(20);
    expect(events).toHaveLength(21);
  });

  it('resolves when an email fails', async () => {
    const { service } = build({ fail: true });

    await expect(service.requested(request)).resolves.toBeUndefined();
  });
});
