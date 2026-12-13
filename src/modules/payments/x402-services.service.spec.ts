import { encodePaymentRequiredHeader } from '@x402/core/http';
import { ErrorCodes } from '../../app/errors/error-codes';
import type { GuardedResponse } from '../../infrastructure/http/guarded-get';
import { InMemoryWorkspaceAccess } from '../identity/in-memory-workspace-access';
import type { ProvidersService } from '../providers/providers.service';
import { X402_USDC } from './domain/x402-service';
import { InMemoryTransactionRepository } from './infrastructure/in-memory-transaction.repository';
import { InMemoryX402AttemptRepository } from './infrastructure/in-memory-x402-attempt.repository';
import { X402ServicesService } from './x402-services.service';

const PAY_TO = '0x00000000000000000000000000000000000000a1';

const asks = (patch = {}): GuardedResponse => ({
  status: 402,
  truncated: false,
  body: Buffer.from(''),
  headers: {
    'payment-required': encodePaymentRequiredHeader({
      x402Version: 2,
      resource: { url: 'https://service.example/rates' },
      accepts: [
        {
          scheme: 'exact',
          network: 'eip155:84532',
          asset: X402_USDC,
          amount: '1000',
          payTo: PAY_TO,
          maxTimeoutSeconds: 600,
          extra: { name: 'USDC', version: '2' },
          ...patch,
        },
      ],
    }),
  },
});

describe('X402ServicesService', () => {
  const caller = { workspaceId: 'ws', userSubject: 'user-1' };
  let response: GuardedResponse;
  let transactions: InMemoryTransactionRepository;
  let attempts: InMemoryX402AttemptRepository;
  let service: X402ServicesService;

  beforeEach(() => {
    response = asks();
    transactions = new InMemoryTransactionRepository();
    attempts = new InMemoryX402AttemptRepository();
    const access = new InMemoryWorkspaceAccess();
    access.seed({ ...caller, role: 'OWNER' });
    const providers = {
      findUrlService: (_workspaceId: string, key: string) =>
        Promise.resolve(
          key === 's'
            ? {
                providerActive: true,
                service: {
                  endpointUrl: 'https://service.example/rates',
                  maxPriceBaseUnits: '5000',
                  payTo: PAY_TO,
                  status: 'ACTIVE',
                },
              }
            : null,
        ),
    } as unknown as ProvidersService;
    service = new X402ServicesService(
      access,
      providers,
      transactions,
      attempts,
      { get: () => Promise.resolve(response) },
    );
  });

  it('quotes the Base Sepolia price', async () => {
    await expect(service.quote({ ...caller, serviceId: 's' })).resolves.toEqual(
      {
        amountBaseUnits: '1000',
        asset: 'USDC',
        network: 'eip155:84532',
        payTo: PAY_TO,
      },
    );
  });

  it.each([
    ['another recipient', { payTo: `0x${'b'.repeat(40)}` }],
    ['a price above the limit', { amount: '6000' }],
    ['mainnet only', { network: 'eip155:8453' }],
  ])('refuses a quote with %s', async (_label, patch) => {
    response = asks(patch);
    await expect(
      service.quote({ ...caller, serviceId: 's' }),
    ).rejects.toMatchObject({ code: ErrorCodes.PAYMENT_SETTLEMENT_DENIED });
  });

  it('does not quote a service without a URL', async () => {
    await expect(
      service.quote({ ...caller, serviceId: 'plain' }),
    ).rejects.toMatchObject({ code: ErrorCodes.SERVICE_NOT_FOUND });
  });

  it('returns a delivery only to the workspace and the bound agent', async () => {
    const tx = await transactions.create({
      workspaceId: 'ws',
      agentId: 'agt',
      paymentRequestId: 'prq',
      amountBaseUnits: '1000',
      asset: 'USDC',
      network: 'eip155:84532',
      providerId: 's',
      createdBySubject: 'user-1',
      correlationId: null,
    });
    await attempts.claim({
      paymentRequestId: 'prq',
      payerAddress: '0xp',
      nonce: '0x1',
      validBefore: new Date(),
    });
    await attempts.saveDelivery('prq', {
      httpStatus: 200,
      contentType: 'text/plain',
      responseBody: 'ok',
      responseHash: 'h',
      deliveryError: null,
      settlementTx: null,
    });
    const base = { ...caller, transactionId: tx.id };
    await expect(
      service.delivery({ ...base, apiKeyAgentId: 'agt' }),
    ).resolves.toMatchObject({ body: 'ok', httpStatus: 200 });
    await expect(
      service.delivery({ ...base, apiKeyAgentId: 'other' }),
    ).rejects.toMatchObject({ code: ErrorCodes.TRANSACTION_NOT_FOUND });
  });
});
