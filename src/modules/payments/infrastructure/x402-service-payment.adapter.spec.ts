import { encodePaymentRequiredHeader } from '@x402/core/http';
import type { GuardedResponse } from '../../../infrastructure/http/guarded-get';
import type { ProvidersService } from '../../providers/providers.service';
import { X402_USDC } from '../domain/x402-service';
import { InMemoryPaymentAuthorizationRepository } from './in-memory-payment-authorization.repository';
import { InMemoryX402AttemptRepository } from './in-memory-x402-attempt.repository';
import { X402ServicePaymentAdapter } from './x402-service-payment.adapter';

const PAY_TO = '0x00000000000000000000000000000000000000a1';
const OTHER = '0x00000000000000000000000000000000000000b2';

const offer = (patch = {}) => ({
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
});
const reply = (status: number, headers = {}, body = ''): GuardedResponse => ({
  status,
  headers,
  body: Buffer.from(body),
  truncated: false,
});
const asks = (patch = {}) =>
  reply(402, {
    'payment-required': encodePaymentRequiredHeader(offer(patch) as never),
  });

const request = {
  paymentRequestId: 'prq',
  workspaceId: 'ws',
  agentId: 'agt',
  amountBaseUnits: '1000',
  asset: 'USDC',
  network: 'eip155:84532',
  providerId: 'fx',
};
const query = {
  workspaceId: 'ws',
  providerId: 'fx',
  paymentRequestId: 'prq',
  agentId: 'agt',
  amountBaseUnits: '1000',
};

describe('X402ServicePaymentAdapter', () => {
  let responses: Array<GuardedResponse | Error>;
  let sent: Array<Record<string, string> | undefined>;
  let chain: { used: boolean; blockTime: Date } | Error;
  let status: string;
  let attempts: InMemoryX402AttemptRepository;
  let authorizations: InMemoryPaymentAuthorizationRepository;
  let adapter: X402ServicePaymentAdapter;
  const sign = jest.fn();

  beforeEach(() => {
    responses = [];
    sent = [];
    chain = { used: false, blockTime: new Date() };
    status = 'ACTIVE';
    sign.mockReset().mockResolvedValue({
      header: 'SIG',
      payerAddress: '0xpayer',
      nonce: '0x01',
      validBefore: new Date('2030-01-01T00:00:00Z'),
    });
    attempts = new InMemoryX402AttemptRepository();
    authorizations = new InMemoryPaymentAuthorizationRepository();
    const providers = {
      findUrlService: () =>
        Promise.resolve({
          providerActive: true,
          service: {
            endpointUrl: 'https://service.example/rates',
            maxPriceBaseUnits: '5000',
            payTo: PAY_TO,
            status,
          },
        }),
    } as unknown as ProvidersService;
    adapter = new X402ServicePaymentAdapter(
      authorizations,
      providers,
      attempts,
      {
        get: (_url, headers) => {
          sent.push(headers);
          const next = responses.shift() ?? new Error('no response');
          return next instanceof Error
            ? Promise.reject(next)
            : Promise.resolve(next);
        },
      },
      { sign },
      {
        read: () =>
          chain instanceof Error
            ? Promise.reject(chain)
            : Promise.resolve(chain),
      },
      { attempts: 2, delayMs: 0 },
    );
  });

  async function run() {
    const authorization = await authorizations.authorize({
      ...request,
      policyVersion: 1,
      policyHash: 'h',
      approvalId: null,
      expiresAt: new Date(Date.now() + 60_000),
    });
    return adapter.execute({
      ...request,
      authorizationId: authorization.id,
      category: null,
    });
  }

  it('pays, stores the response and reports SETTLED', async () => {
    responses = [
      asks(),
      reply(200, { 'content-type': 'application/json' }, '{"usd":1}'),
    ];
    chain = { used: true, blockTime: new Date() };
    await expect(run()).resolves.toMatchObject({
      outcome: 'SETTLED',
      settlementReference: 'x402-nonce:0x01',
    });
    expect(sent[1]).toEqual({ 'PAYMENT-SIGNATURE': 'SIG' });
    await expect(attempts.find('prq')).resolves.toMatchObject({
      responseBody: '{"usd":1}',
      deliveryError: null,
    });
  });

  it.each([
    ['wrong recipient', asks({ payTo: OTHER })],
    ['changed price', asks({ amount: '2000' })],
    ['mainnet only', asks({ network: 'eip155:8453' })],
    ['free response', reply(200)],
    ['unreadable request', reply(402, { 'payment-required': '!!' })],
    ['unreachable', new Error('down')],
  ])('signs nothing on %s', async (_label, first) => {
    responses = [first];
    await expect(run()).resolves.toMatchObject({ outcome: 'FAILED' });
    expect(sign).not.toHaveBeenCalled();
    expect(sent).toHaveLength(1);
  });

  it('refuses a paused service without calling it', async () => {
    status = 'PAUSED';
    await expect(run()).resolves.toMatchObject({ outcome: 'FAILED' });
    expect(sent).toHaveLength(0);
  });

  it('is UNKNOWN, never FAILED, when the call fails after sending', async () => {
    responses = [asks(), new Error('timeout')];
    await expect(run()).resolves.toMatchObject({ outcome: 'UNKNOWN' });
  });

  it('is UNKNOWN when the chain cannot be read', async () => {
    responses = [asks(), reply(200, {}, 'ok')];
    chain = new Error('rpc down');
    await expect(run()).resolves.toMatchObject({ outcome: 'UNKNOWN' });
  });

  it('does not believe a success claim while the nonce is unused', async () => {
    responses = [asks(), reply(200, {}, 'ok')];
    await expect(run()).resolves.toMatchObject({ outcome: 'UNKNOWN' });
  });

  it('records an oversized or binary response without its body', async () => {
    responses = [asks(), reply(200, { 'content-type': 'image/png' }, 'PNG')];
    chain = { used: true, blockTime: new Date() };
    await run();
    await expect(attempts.find('prq')).resolves.toMatchObject({
      responseBody: null,
      deliveryError: 'Response is not text or JSON',
    });
  });

  it('does not store a text body holding a NUL byte', async () => {
    responses = [
      asks(),
      reply(200, { 'content-type': 'text/plain' }, 'a\u0000b'),
    ];
    chain = { used: true, blockTime: new Date() };
    await run();
    await expect(attempts.find('prq')).resolves.toMatchObject({
      responseBody: null,
      deliveryError: 'Response is not text or JSON',
    });
  });

  it('sends nothing when another caller holds the attempt', async () => {
    await attempts.claim({
      paymentRequestId: 'prq',
      payerAddress: '0xp',
      nonce: '0x9',
      validBefore: new Date(),
    });
    responses = [asks()];
    await expect(run()).resolves.toMatchObject({ outcome: 'UNKNOWN' });
    expect(sent).toHaveLength(1);
  });

  it('reconcile closes an unsent attempt, and settle can no longer send', async () => {
    await expect(adapter.findOutcome(query)).resolves.toMatchObject({
      outcome: 'FAILED',
    });
    responses = [asks()];
    await expect(run()).resolves.toMatchObject({ outcome: 'UNKNOWN' });
    expect(sent).toHaveLength(1);
  });

  it('reconcile finishes a sent attempt from the chain', async () => {
    responses = [asks(), new Error('timeout')];
    await run();
    chain = { used: true, blockTime: new Date() };
    await expect(adapter.findOutcome(query)).resolves.toMatchObject({
      outcome: 'SETTLED',
    });
  });

  it('reconcile reports FAILED once the window expired unused', async () => {
    responses = [asks(), new Error('timeout')];
    await run();
    chain = { used: false, blockTime: new Date('2031-01-01T00:00:00Z') };
    await expect(adapter.findOutcome(query)).resolves.toMatchObject({
      outcome: 'FAILED',
    });
  });
});
