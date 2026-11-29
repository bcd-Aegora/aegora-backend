import { formatGovernanceEvent } from './governance-event-log';

describe('formatGovernanceEvent', () => {
  it('emits only allowlisted governance fields', () => {
    const line = formatGovernanceEvent({
      event: 'preflight.evaluated',
      workspaceId: 'ws_1',
      correlationId: 'cor_1',
      decision: 'ALLOW',
      reasonCodes: [],
      paymentRequestId: 'prq_1',
      policyVersion: 1,
    });

    expect(JSON.parse(line)).toEqual({
      event: 'preflight.evaluated',
      workspaceId: 'ws_1',
      correlationId: 'cor_1',
      decision: 'ALLOW',
      reasonCodes: [],
      paymentRequestId: 'prq_1',
      policyVersion: 1,
    });
    expect(line).not.toMatch(/authorization|private.?key|Bearer/i);
  });

  it('drops unknown keys if callers spread extras', () => {
    const leaky = {
      event: 'payment.settled' as const,
      workspaceId: 'ws_1',
      correlationId: null,
      transactionId: 'tx_1',
      transactionStatus: 'SETTLED',
      authorizationHeader: 'Bearer secret-token',
      privateKey: `0x${'ab'.repeat(32)}`,
    };
    const line = formatGovernanceEvent(
      leaky as unknown as Parameters<typeof formatGovernanceEvent>[0],
    );

    const parsed = JSON.parse(line) as Record<string, unknown>;
    expect(parsed.authorizationHeader).toBeUndefined();
    expect(parsed.privateKey).toBeUndefined();
    expect(line).not.toContain('secret-token');
    expect(line).not.toMatch(/0x[a-fA-F0-9]{64}/);
  });
});

