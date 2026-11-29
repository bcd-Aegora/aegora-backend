import type { PaymentPayload, SettleResponse } from '@x402/core/types';
import {
  buildBoundPaymentRequired,
  settleBoundPaymentViaFacilitator,
} from './x402-sandbox-settlement';

describe('x402-sandbox-settlement', () => {
  const input = {
    paymentRequestId: 'prq_1',
    amountBaseUnits: '1000',
    network: 'eip155:84532',
    payTo: '0x00000000000000000000000000000000000000a1',
    assetAddress: '0x00000000000000000000000000000000000000b2',
  };

  it('builds exact V2 payment requirements from bound fields', () => {
    const required = buildBoundPaymentRequired(input);
    expect(required.x402Version).toBe(2);
    expect(required.accepts).toHaveLength(1);
    expect(required.accepts[0]).toMatchObject({
      scheme: 'exact',
      network: 'eip155:84532',
      amount: '1000',
      payTo: input.payTo,
      asset: input.assetAddress,
    });
  });

  it('settles when facilitator verify+settle succeed', async () => {
    const payload = { x402Version: 2 } as PaymentPayload;
    const result = await settleBoundPaymentViaFacilitator({
      input,
      payloadFactory: {
        createPaymentPayload: async () => payload,
      },
      facilitator: {
        verify: async () => ({ isValid: true }),
        settle: async () =>
          ({
            success: true,
            transaction: '0xabc',
            network: 'eip155:84532',
          }) satisfies SettleResponse,
      },
    });

    expect(result).toEqual({
      outcome: 'SETTLED',
      settlementReference: 'x402:0xabc',
      failureDetail: null,
    });
  });

  it('fails closed when facilitator rejects verify', async () => {
    const result = await settleBoundPaymentViaFacilitator({
      input,
      payloadFactory: {
        createPaymentPayload: async () =>
          ({ x402Version: 2 }) as PaymentPayload,
      },
      facilitator: {
        verify: async () => ({
          isValid: false,
          invalidReason: 'insufficient_funds',
        }),
        settle: async () => {
          throw new Error('should not settle');
        },
      },
    });

    expect(result.outcome).toBe('FAILED');
    expect(result.failureDetail).toMatch(/insufficient_funds/);
  });
});
