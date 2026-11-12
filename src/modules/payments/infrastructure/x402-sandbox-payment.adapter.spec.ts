import { ConfigService } from '@nestjs/config';
import { ErrorCodes } from '../../../app/errors/error-codes';
import { InMemoryPaymentAuthorizationRepository } from './in-memory-payment-authorization.repository';
import { X402SandboxPaymentAdapter } from './x402-sandbox-payment.adapter';

describe('X402SandboxPaymentAdapter', () => {
  const now = new Date('2026-11-11T12:00:00.000Z');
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

  it('fails closed when facilitator URL is missing', async () => {
    const auth = await seedAuth();
    const result = await adapter({}).execute({
      authorizationId: auth.id,
      paymentRequestId: 'prq_x402',
      workspaceId: 'ws_1',
      agentId: 'agt_1',
      amountBaseUnits: '1000',
      asset: 'USDC',
      network: 'eip155:84532',
      providerId: 'prov_1',
      category: null,
      now,
    });
    expect(result.outcome).toBe('FAILED');
    expect(result.failureDetail).toMatch(/facilitator/i);
  });

  it('fails closed when signer mode is unset even if facilitator is set', async () => {
    const auth = await seedAuth();
    const result = await adapter({
      X402_FACILITATOR_URL: 'https://facilitator.example',
    }).execute({
      authorizationId: auth.id,
      paymentRequestId: 'prq_x402',
      workspaceId: 'ws_1',
      agentId: 'agt_1',
      amountBaseUnits: '1000',
      asset: 'USDC',
      network: 'eip155:84532',
      providerId: 'prov_1',
      category: null,
      now,
    });
    expect(result.outcome).toBe('FAILED');
    expect(result.failureDetail).toMatch(/signer/i);
  });

  it('fails closed when PaymentManager address is missing', async () => {
    const auth = await seedAuth();
    const result = await adapter({
      X402_FACILITATOR_URL: 'https://facilitator.example',
      PAYMENT_SIGNER_MODE: 'env',
    }).execute({
      authorizationId: auth.id,
      paymentRequestId: 'prq_x402',
      workspaceId: 'ws_1',
      agentId: 'agt_1',
      amountBaseUnits: '1000',
      asset: 'USDC',
      network: 'eip155:84532',
      providerId: 'prov_1',
      category: null,
      now,
    });
    expect(result.outcome).toBe('FAILED');
    expect(result.failureDetail).toMatch(/PaymentManager/i);
  });

  it('refuses execution without a matching authorization', async () => {
    await expect(
      adapter({
        X402_FACILITATOR_URL: 'https://facilitator.example',
        PAYMENT_SIGNER_MODE: 'env',
        AEGORA_PAYMENT_MANAGER_ADDRESS: '0xabc',
      }).execute({
        authorizationId: 'missing',
        paymentRequestId: 'prq_x402',
        workspaceId: 'ws_1',
        agentId: 'agt_1',
        amountBaseUnits: '1000',
        asset: 'USDC',
        network: 'eip155:84532',
        providerId: 'prov_1',
        category: null,
        now,
      }),
    ).rejects.toMatchObject({
      code: ErrorCodes.PAYMENT_AUTHORIZATION_NOT_FOUND,
    });
  });

  it('still does not settle when fully configured (signing not enabled yet)', async () => {
    const auth = await seedAuth();
    const result = await adapter({
      X402_FACILITATOR_URL: 'https://facilitator.example',
      PAYMENT_SIGNER_MODE: 'env',
      AEGORA_PAYMENT_MANAGER_ADDRESS: '0xabc',
    }).execute({
      authorizationId: auth.id,
      paymentRequestId: 'prq_x402',
      workspaceId: 'ws_1',
      agentId: 'agt_1',
      amountBaseUnits: '1000',
      asset: 'USDC',
      network: 'eip155:84532',
      providerId: 'prov_1',
      category: null,
      now,
    });
    expect(result.outcome).toBe('FAILED');
    expect(result.failureDetail).toMatch(/not enabled/i);
  });
});
