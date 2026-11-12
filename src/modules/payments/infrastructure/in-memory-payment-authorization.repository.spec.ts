import { ErrorCodes } from '../../../app/errors/error-codes';
import { PaymentAuthorizationStatuses } from '../domain/payment-authorization-status';
import { InMemoryPaymentAuthorizationRepository } from './in-memory-payment-authorization.repository';

describe('InMemoryPaymentAuthorizationRepository', () => {
  const now = new Date('2026-11-11T12:00:00.000Z');
  let repo: InMemoryPaymentAuthorizationRepository;

  beforeEach(() => {
    repo = new InMemoryPaymentAuthorizationRepository();
  });

  const baseInput = {
    paymentRequestId: 'prq_1',
    workspaceId: 'ws_1',
    agentId: 'agt_1',
    amountBaseUnits: '1000',
    asset: 'USDC',
    network: 'eip155:84532',
    providerId: 'prov_1',
    policyVersion: 1,
    policyHash: 'hash',
    approvalId: null as string | null,
    expiresAt: new Date(now.getTime() + 60_000),
  };

  it('is idempotent for the same binding', async () => {
    const first = await repo.authorize(baseInput);
    const second = await repo.authorize(baseInput);
    expect(second.id).toBe(first.id);
  });

  it('rejects a conflicting re-authorize', async () => {
    await repo.authorize(baseInput);
    await expect(
      repo.authorize({ ...baseInput, amountBaseUnits: '999' }),
    ).rejects.toMatchObject({
      code: ErrorCodes.PAYMENT_AUTHORIZATION_MISMATCH,
    });
  });

  it('assertReady fails on amount mismatch', async () => {
    const auth = await repo.authorize(baseInput);
    await expect(
      repo.assertReadyForSettlement(
        auth.id,
        {
          paymentRequestId: 'prq_1',
          workspaceId: 'ws_1',
          agentId: 'agt_1',
          amountBaseUnits: '999',
          asset: 'USDC',
          network: 'eip155:84532',
          providerId: 'prov_1',
        },
        now,
      ),
    ).rejects.toMatchObject({
      code: ErrorCodes.PAYMENT_AUTHORIZATION_MISMATCH,
    });
  });

  it('assertReady fails after consume', async () => {
    const auth = await repo.authorize(baseInput);
    await repo.consume(auth.id, now);
    await expect(
      repo.assertReadyForSettlement(
        auth.id,
        {
          paymentRequestId: 'prq_1',
          workspaceId: 'ws_1',
          agentId: 'agt_1',
          amountBaseUnits: '1000',
          asset: 'USDC',
          network: 'eip155:84532',
          providerId: 'prov_1',
        },
        now,
      ),
    ).rejects.toMatchObject({
      code: ErrorCodes.PAYMENT_AUTHORIZATION_CONSUMED,
    });
    expect((await repo.findByPaymentRequestId('prq_1'))?.status).toBe(
      PaymentAuthorizationStatuses.CONSUMED,
    );
  });

  it('assertReady fails when expired', async () => {
    const auth = await repo.authorize({
      ...baseInput,
      expiresAt: new Date(now.getTime() - 1),
    });
    await expect(
      repo.assertReadyForSettlement(
        auth.id,
        {
          paymentRequestId: 'prq_1',
          workspaceId: 'ws_1',
          agentId: 'agt_1',
          amountBaseUnits: '1000',
          asset: 'USDC',
          network: 'eip155:84532',
          providerId: 'prov_1',
        },
        now,
      ),
    ).rejects.toMatchObject({
      code: ErrorCodes.PAYMENT_AUTHORIZATION_EXPIRED,
    });
  });
});
