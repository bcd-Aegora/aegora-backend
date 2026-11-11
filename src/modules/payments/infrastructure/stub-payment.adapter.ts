import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type {
  PaymentExecuteInput,
  PaymentExecuteResult,
  PaymentPort,
} from '../ports/payment.port';

/**
 * Simulated settlement only. No RPC, facilitator, or signing keys.
 * Force failure when providerId contains the token `stub_fail`.
 */
@Injectable()
export class StubPaymentAdapter implements PaymentPort {
  async execute(input: PaymentExecuteInput): Promise<PaymentExecuteResult> {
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
