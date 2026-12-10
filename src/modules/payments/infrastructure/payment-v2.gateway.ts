import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  createPaymentV2Adapters,
  type PaymentV2Adapters,
} from '../../../infrastructure/blockchain/v2/payment-v2.factory';

/**
 * Shared, lazily created Protocol V2 payment writers for `PAYMENT_MANAGER_MODE=rpc-v2`.
 *
 * Config: BLOCKCHAIN_RPC_URL, CHAIN_ID, AEGORA_DEPLOYMENT_MANIFEST_PATH (schemaVersion 2),
 * PAYMENT_AUTHORIZER_PRIVATE_KEY (AUTHORIZER_ROLE), SETTLEMENT_SIGNER_PRIVATE_KEY (EXECUTOR_ROLE),
 * optional AEGORA_V2_DEPLOYMENT_BLOCK. There is no fallback between the two roles.
 *
 * The first `get()` connects. A failure is not cached, so a later call retries once config is fixed.
 */
@Injectable()
export class PaymentV2Gateway {
  private adapters: PaymentV2Adapters | null = null;
  private pending: Promise<PaymentV2Adapters> | null = null;
  private injected: PaymentV2Adapters | null = null;

  constructor(private readonly config: ConfigService) {}

  /** Test-only seam for in-memory adapters. */
  useAdapters(adapters: PaymentV2Adapters): void {
    this.injected = adapters;
  }

  async get(): Promise<PaymentV2Adapters> {
    if (this.injected) return this.injected;
    if (this.adapters) return this.adapters;
    this.pending ??= createPaymentV2Adapters({
      rpcUrl: required(this.config, 'BLOCKCHAIN_RPC_URL'),
      expectedChainId: Number(required(this.config, 'CHAIN_ID')),
      manifestPath: required(this.config, 'AEGORA_DEPLOYMENT_MANIFEST_PATH'),
      authorizerPrivateKey: required(
        this.config,
        'PAYMENT_AUTHORIZER_PRIVATE_KEY',
      ),
      executorPrivateKey: required(
        this.config,
        'SETTLEMENT_SIGNER_PRIVATE_KEY',
      ),
      fromBlock: Number(
        this.config.get<string>('AEGORA_V2_DEPLOYMENT_BLOCK') ?? 0,
      ),
    })
      .then((adapters) => {
        this.adapters = adapters;
        return adapters;
      })
      .finally(() => {
        this.pending = null;
      });
    return this.pending;
  }
}

function required(config: ConfigService, key: string): string {
  const value = config.get<string>(key)?.trim();
  if (!value) {
    throw new Error(`missing ${key}`);
  }
  return value;
}
