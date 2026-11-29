import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type {
  PaymentExecuteInput,
  PaymentExecuteResult,
  PaymentPort,
} from '../ports/payment.port';
import {
  PAYMENT_AUTHORIZATION_PORT,
  type PaymentAuthorizationPort,
} from '../ports/payment-authorization.port';

/**
 * Simulated settlement only. No RPC, facilitator, or signing keys.
 * Still requires a bound payment authorization (ADR-0010 gate).
 * Force failure when providerId contains the token `stub_fail`.
 */
@Injectable()
export class StubPaymentAdapter implements PaymentPort {
  constructor(
    @Inject(PAYMENT_AUTHORIZATION_PORT)
    private readonly authorizations: PaymentAuthorizationPort,
  ) {}

  async execute(input: PaymentExecuteInput): Promise<PaymentExecuteResult> {
    const now = input.now ?? new Date();
    await this.authorizations.assertReadyForSettlement(
      input.authorizationId,
      {
        paymentRequestId: input.paymentRequestId,
        workspaceId: input.workspaceId,
        agentId: input.agentId,
        amountBaseUnits: input.amountBaseUnits,
        asset: input.asset,
        network: input.network,
        providerId: input.providerId,
      },
      now,
    );

    if (input.providerId.includes('stub_fail')) {
      return {
        outcome: 'FAILED',
        settlementReference: null,
        failureDetail: 'Stub adapter forced failure for provider',
      };
    }

    return {
      outcome: 'SETTLED',
      settlementReference: `stub:${randomUUID()}`,
      failureDetail: null,
    };
  }
}
