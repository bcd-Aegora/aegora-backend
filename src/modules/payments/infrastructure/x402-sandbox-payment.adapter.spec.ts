import { ConfigService } from '@nestjs/config';
import type { PaymentPayload, SettleResponse } from '@x402/core/types';
import { ErrorCodes } from '../../../app/errors/error-codes';
import { InMemoryPaymentAuthorizationRepository } from './in-memory-payment-authorization.repository';
import { X402SandboxPaymentAdapter } from './x402-sandbox-payment.adapter';

describe('X402SandboxPaymentAdapter', () => {
  const now = new Date('2026-11-12T04:00:00.000Z');
  const payTo = '0x00000000000000000000000000000000000000a1';
  const assetAddress = '0x00000000000000000000000000000000000000b2';
  let authorizations: InMemoryPaymentAuthorizationRepository;

  beforeEach(() => {
    authorizations = new InMemoryPaymentAuthorizationRepository();
  });

  async function seedAuth() {
    return authorizations.authorize({
      paymentRequestId: 'prq_x402',
      workspaceId: 'ws_1',
      agentId: 'agt_1',
      amountBaseUnits: '1000',
      asset: 'USDC',
      network: 'eip155:84532',
      providerId: 'prov_1',
      policyVersion: 1,
      policyHash: 'hash',
      approvalId: null,
      expiresAt: new Date(now.getTime() + 60_000),
    });
  }

  function adapter(env: Record<string, string | undefined>) {
    const config = {
      get: (key: string) => env[key],
    } as ConfigService;
    return new X402SandboxPaymentAdapter(config, authorizations);
  }

  const baseExecute = (authorizationId: string) => ({
    authorizationId,
    paymentRequestId: 'prq_x402',
    workspaceId: 'ws_1',
    agentId: 'agt_1',
    amountBaseUnits: '1000',
    asset: 'USDC',
    network: 'eip155:84532',
    providerId: 'prov_1',
    category: null as string | null,
    payTo,
    assetAddress,
    now,
  });

  it('fails closed when facilitator URL is missing', async () => {
    const auth = await seedAuth();
    const result = await adapter({}).execute(baseExecute(auth.id));
    expect(result.outcome).toBe('FAILED');
    expect(result.failureDetail).toMatch(/facilitator/i);
  });

  it('fails closed when signer mode is unset', async () => {
    const auth = await seedAuth();
    const result = await adapter({
      X402_FACILITATOR_URL: 'https://facilitator.example',
    }).execute(baseExecute(auth.id));
    expect(result.outcome).toBe('FAILED');
    expect(result.failureDetail).toMatch(/signer/i);
  });

  it('fails closed when PaymentManager address is missing', async () => {
    const auth = await seedAuth();
    const result = await adapter({
      X402_FACILITATOR_URL: 'https://facilitator.example',
      PAYMENT_SIGNER_MODE: 'env',
    }).execute(baseExecute(auth.id));
    expect(result.outcome).toBe('FAILED');
    expect(result.failureDetail).toMatch(/PaymentManager/i);
  });

  it('refuses execution without a matching authorization', async () => {
    await expect(
      adapter({
        X402_FACILITATOR_URL: 'https://facilitator.example',
        PAYMENT_SIGNER_MODE: 'env',
        AEGORA_PAYMENT_MANAGER_ADDRESS: '0xabc',
      }).execute(baseExecute('missing')),
    ).rejects.toMatchObject({
      code: ErrorCodes.PAYMENT_AUTHORIZATION_NOT_FOUND,
    });
  });

  it('settles via facilitator when fully configured (test gateway)', async () => {
    const auth = await seedAuth();
    const x402 = adapter({
      X402_FACILITATOR_URL: 'https://facilitator.example',
      PAYMENT_SIGNER_MODE: 'env',
      AEGORA_PAYMENT_MANAGER_ADDRESS: '0xabc',
    });
    x402.useTestGateway({
      payloadFactory: {
        createPaymentPayload: async () =>
          ({ x402Version: 2 }) as PaymentPayload,
      },
      facilitator: {
        verify: async () => ({ isValid: true }),
        settle: async () =>
          ({
            success: true,
            transaction: '0xdead',
            network: 'eip155:84532',
          }) satisfies SettleResponse,
      },
    });

    const result = await x402.execute(baseExecute(auth.id));
    expect(result.outcome).toBe('SETTLED');
    expect(result.settlementReference).toBe('x402:0xdead');
  });
});
