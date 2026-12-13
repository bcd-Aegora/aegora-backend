import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { PaymentRequired } from '@x402/core/types';
import { guardedGet } from '../../../infrastructure/http/guarded-get';
import { MAX_BODY_BYTES } from '../domain/x402-service';
import type {
  PaidServiceClient,
  PaymentSigner,
} from '../ports/x402-service.ports';
import { signX402Payment } from './x402-signer';

@Injectable()
export class GuardedPaidServiceClient implements PaidServiceClient {
  constructor(private readonly config: ConfigService) {}
  get(url: string, headers?: Record<string, string>) {
    return guardedGet({
      url,
      headers,
      production: this.config.get<string>('NODE_ENV') === 'production',
      maxBytes: MAX_BODY_BYTES,
      // The service settles on chain before answering a paid request.
      timeoutMs: headers ? 30_000 : 10_000,
    });
  }
}

@Injectable()
export class EnvPaymentSigner implements PaymentSigner {
  constructor(private readonly config: ConfigService) {}
  sign(required: PaymentRequired) {
    const key =
      this.config.get<string>('PAYMENT_SIGNER_PRIVATE_KEY')?.trim() ?? '';
    return signX402Payment(key as `0x${string}`, required);
  }
}
