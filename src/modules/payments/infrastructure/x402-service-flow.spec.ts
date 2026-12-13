import type { ConfigService } from '@nestjs/config';
import {
  decodePaymentSignatureHeader,
  encodePaymentRequiredHeader,
} from '@x402/core/http';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import type { ProvidersService } from '../../providers/providers.service';
import { X402_USDC } from '../domain/x402-service';
import { InMemoryPaymentAuthorizationRepository } from './in-memory-payment-authorization.repository';
import { InMemoryX402AttemptRepository } from './in-memory-x402-attempt.repository';
import { X402ServicePaymentAdapter } from './x402-service-payment.adapter';
import {
  EnvPaymentSigner,
  GuardedPaidServiceClient,
} from './x402-service.clients';

const PAY_TO = '0x00000000000000000000000000000000000000a1';

/** The real HTTP client and signer against a local x402 server. */
describe('x402 pay and deliver against a local service', () => {
  const key = generatePrivateKey();
  let server: Server;
  let url: string;
  let signedBy: string | null = null;

  beforeAll((done) => {
    server = createServer((req, res) => {
      const signature = req.headers['payment-signature'];
      if (typeof signature !== 'string') {
        res
          .writeHead(402, {
            'PAYMENT-REQUIRED': encodePaymentRequiredHeader({
              x402Version: 2,
              resource: { url },
              accepts: [
                {
                  scheme: 'exact',
                  network: 'eip155:84532',
                  asset: X402_USDC,
                  amount: '1000',
                  payTo: PAY_TO,
                  maxTimeoutSeconds: 600,
                  extra: { name: 'USDC', version: '2', invoiceId: 'i1' },
                },
              ],
            }),
          })
          .end();
        return;
      }
      const payload = decodePaymentSignatureHeader(signature);
      signedBy = (payload.payload as { authorization: { from: string } })
        .authorization.from;
      res
        .writeHead(200, { 'content-type': 'application/json' })
        .end('{"rate":4.2}');
    }).listen(0, '127.0.0.1', () => {
      url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/rates`;
      done();
    });
  });
  afterAll((done) => {
    server.close(done);
  });

  it('pays with a real signature and stores what came back', async () => {
    const config = {
      get: (name: string) =>
        name === 'PAYMENT_SIGNER_PRIVATE_KEY' ? key : undefined,
    } as unknown as ConfigService;
    const authorizations = new InMemoryPaymentAuthorizationRepository();
    const attempts = new InMemoryX402AttemptRepository();
    const adapter = new X402ServicePaymentAdapter(
      authorizations,
      {
        findUrlService: () =>
          Promise.resolve({
            providerActive: true,
            service: {
              endpointUrl: url,
              maxPriceBaseUnits: '5000',
              payTo: PAY_TO,
              status: 'ACTIVE',
            },
          }),
      } as unknown as ProvidersService,
      attempts,
      new GuardedPaidServiceClient(config),
      new EnvPaymentSigner(config),
      { read: () => Promise.resolve({ used: true, blockTime: new Date() }) },
    );
    const request = {
      paymentRequestId: 'prq_flow',
      workspaceId: 'ws',
      agentId: 'agt',
      amountBaseUnits: '1000',
      asset: 'USDC',
      network: 'eip155:84532',
      providerId: 'fx',
    };
    const authorization = await authorizations.authorize({
      ...request,
      policyVersion: 1,
      policyHash: 'h',
      approvalId: null,
      expiresAt: new Date(Date.now() + 60_000),
    });

    await expect(
      adapter.execute({
        ...request,
        authorizationId: authorization.id,
        category: null,
      }),
    ).resolves.toMatchObject({ outcome: 'SETTLED' });
    expect(signedBy).toBe(privateKeyToAccount(key).address);
    await expect(attempts.find('prq_flow')).resolves.toMatchObject({
      responseBody: '{"rate":4.2}',
    });
  });
});
