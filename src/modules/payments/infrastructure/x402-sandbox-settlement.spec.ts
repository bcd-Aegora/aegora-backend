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

  describe('once settlement has been requested', () => {
    const settleWith = (settle: () => Promise<SettleResponse>) =>
      settleBoundPaymentViaFacilitator({
        input,
        payloadFactory: {
          createPaymentPayload: async () =>
            ({ x402Version: 2 }) as PaymentPayload,
        },
        facilitator: { verify: async () => ({ isValid: true }), settle },
      });

    it('reports an unknown outcome when the call fails', async () => {
      const result = await settleWith(async () => {
        throw new Error('socket hang up');
      });

      expect(result.outcome).toBe('UNKNOWN');
      expect(result.failureDetail).toMatch(/socket hang up/);
    });

    it('reports an unknown outcome when a transaction was sent', async () => {
      const result = await settleWith(async () => ({
        success: false,
        errorReason: 'confirmation_timeout',
        transaction: '0xabc',
        network: 'eip155:84532',
      }));

      expect(result).toMatchObject({
        outcome: 'UNKNOWN',
        settlementReference: '0xabc',
      });
    });

    it('fails when the facilitator refuses without sending anything', async () => {
      const result = await settleWith(async () => ({
        success: false,
        errorReason: 'insufficient_funds',
        transaction: '',
        network: 'eip155:84532',
      }));

      expect(result.outcome).toBe('FAILED');
    });
  });
});

it('adds the token name and version for test USDC', () => {
  const required = buildBoundPaymentRequired({
    paymentRequestId: 'prq',
    amountBaseUnits: '1',
    network: 'eip155:84532',
    payTo: '0x00000000000000000000000000000000000000a1',
    assetAddress: '0x036CbD53842c5426634e7929541eC2318f3dCF7e',
  });
  expect(required.accepts[0]!.extra).toEqual({ name: 'USDC', version: '2' });
});
