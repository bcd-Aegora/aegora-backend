import type {
  PaymentPayload,
  PaymentRequired,
  PaymentRequirements,
  SettleResponse,
  VerifyResponse,
} from '@x402/core/types';
import {
  X402_NETWORK,
  X402_USDC,
  X402_USDC_EXTRA,
} from '../domain/x402-service';
import type { PaymentExecuteOutcome } from '../ports/payment.port';

export type X402BoundSettleInput = {
  paymentRequestId: string;
  amountBaseUnits: string;
  network: string;
  payTo: string;
  assetAddress: string;
  maxTimeoutSeconds?: number;
};

export type X402FacilitatorGateway = {
  verify(
    paymentPayload: PaymentPayload,
    paymentRequirements: PaymentRequirements,
  ): Promise<VerifyResponse>;
  settle(
    paymentPayload: PaymentPayload,
    paymentRequirements: PaymentRequirements,
  ): Promise<SettleResponse>;
};

export type X402PayloadFactory = {
  createPaymentPayload(
    paymentRequired: PaymentRequired,
  ): Promise<PaymentPayload>;
};

/** Build a V2 PaymentRequired declaration from Aegora-bound settle fields. */
export function buildBoundPaymentRequired(
  input: X402BoundSettleInput,
): PaymentRequired {
  const requirements: PaymentRequirements = {
    scheme: 'exact',
    network: input.network as `${string}:${string}`,
    asset: input.assetAddress,
    amount: input.amountBaseUnits,
    payTo: input.payTo,
    maxTimeoutSeconds: input.maxTimeoutSeconds ?? 300,
    // The EVM exact scheme needs the token's EIP-712 name and version to sign.
    extra:
      input.network === X402_NETWORK &&
      input.assetAddress.toLowerCase() === X402_USDC.toLowerCase()
        ? { ...X402_USDC_EXTRA }
        : {},
  };

  return {
    x402Version: 2,
    resource: {
      url: `aegora://payments/${input.paymentRequestId}`,
      description: 'Aegora governed payment settlement',
      mimeType: 'application/json',
    },
    accepts: [requirements],
  };
}

/**
 * Sign a bound payment and settle through a facilitator.
 * Caller must already have enforced PaymentManager / off-chain authorization.
 *
 * `FAILED` means nothing was sent. Once settlement is requested, a lost reply or
 * a sent transaction is `UNKNOWN`: the money may have moved.
 */
export async function settleBoundPaymentViaFacilitator(args: {
  input: X402BoundSettleInput;
  payloadFactory: X402PayloadFactory;
  facilitator: X402FacilitatorGateway;
}): Promise<{
  outcome: PaymentExecuteOutcome;
  settlementReference: string | null;
  failureDetail: string | null;
}> {
  const paymentRequired = buildBoundPaymentRequired(args.input);
  const requirements = paymentRequired.accepts[0]!;

  let payload: PaymentPayload;
  try {
    payload = await args.payloadFactory.createPaymentPayload(paymentRequired);
  } catch (err) {
    return {
      outcome: 'FAILED',
      settlementReference: null,
      failureDetail: `x402 payload signing failed: ${safeError(err)}`,
    };
  }

  let verify: VerifyResponse;
  try {
    verify = await args.facilitator.verify(payload, requirements);
  } catch (err) {
    return {
      outcome: 'FAILED',
      settlementReference: null,
      failureDetail: `x402 facilitator verify failed: ${safeError(err)}`,
    };
  }

  if (!verify.isValid) {
    return {
      outcome: 'FAILED',
      settlementReference: null,
      failureDetail:
        verify.invalidMessage ??
        verify.invalidReason ??
        'x402 facilitator rejected payment payload',
    };
  }

  let settle: SettleResponse;
  try {
    settle = await args.facilitator.settle(payload, requirements);
  } catch (err) {
    return {
      outcome: 'UNKNOWN',
      settlementReference: null,
      failureDetail: `x402 settlement outcome unknown, check the chain: ${safeError(err)}`,
    };
  }

  if (!settle.success) {
    return {
      outcome: settle.transaction ? 'UNKNOWN' : 'FAILED',
      settlementReference: settle.transaction || null,
      failureDetail:
        settle.errorMessage ??
        settle.errorReason ??
        'x402 facilitator settle returned unsuccessful',
    };
  }

  return {
    outcome: 'SETTLED',
    settlementReference: settle.transaction
      ? `x402:${settle.transaction}`
      : null,
    failureDetail: null,
  };
}

function safeError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  return message.replace(/0x[a-fA-F0-9]{64}/g, '0x[redacted]');
}
