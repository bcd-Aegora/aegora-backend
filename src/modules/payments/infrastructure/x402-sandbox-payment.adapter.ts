import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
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
 * Sandbox x402 adapter (ADR-0010).
 *
 * Fail-closed until facilitator URL **and** a controlled-signer mode are
 * configured. Does not settle, sign, or call RPC without both. Never reads
 * or logs raw private keys into responses.
 *
 * Default demo path remains `StubPaymentAdapter` (`PAYMENT_ADAPTER=stub`).
 */
@Injectable()
export class X402SandboxPaymentAdapter implements PaymentPort {
  constructor(
    private readonly config: ConfigService,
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

    const facilitatorUrl = (
      this.config.get<string>('X402_FACILITATOR_URL') ?? ''
    ).trim();
    if (!facilitatorUrl) {
      return {
        outcome: 'FAILED',
        settlementReference: null,
        failureDetail:
          'x402 facilitator not configured (set X402_FACILITATOR_URL)',
      };
    }

    const signerMode = (
      this.config.get<string>('PAYMENT_SIGNER_MODE') ?? ''
    )
      .trim()
      .toLowerCase();
    // env | kms — presence only; never load key material into this adapter yet
    if (signerMode !== 'env' && signerMode !== 'kms') {
      return {
        outcome: 'FAILED',
        settlementReference: null,
        failureDetail:
          'controlled payment signer not configured (set PAYMENT_SIGNER_MODE=env|kms)',
      };
    }

    if (!this.config.get<string>('AEGORA_PAYMENT_MANAGER_ADDRESS')?.trim()) {
      return {
        outcome: 'FAILED',
        settlementReference: null,
        failureDetail:
          'AegoraPaymentManager address not configured (on-chain gate required before signing)',
      };
    }

    // Real facilitator + EIP-3009 / Permit2 signing lands in a later slice once
    // contracts export PaymentManager ABI and sandbox credentials exist.
    return {
      outcome: 'FAILED',
      settlementReference: null,
      failureDetail:
        'x402 sandbox adapter is wired but settlement signing is not enabled in this build',
    };
  }
}
