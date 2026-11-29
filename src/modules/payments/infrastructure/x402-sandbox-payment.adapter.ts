import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { x402Client } from '@x402/core/client';
import { HTTPFacilitatorClient } from '@x402/core/server';
import { ExactEvmScheme } from '@x402/evm';
import { privateKeyToAccount } from 'viem/accounts';
import type {
  PaymentExecuteInput,
  PaymentExecuteResult,
  PaymentPort,
} from '../ports/payment.port';
import {
  PAYMENT_AUTHORIZATION_PORT,
  type PaymentAuthorizationPort,
} from '../ports/payment-authorization.port';
import {
  settleBoundPaymentViaFacilitator,
  type X402FacilitatorGateway,
  type X402PayloadFactory,
} from './x402-sandbox-settlement';

/**
 * Sandbox x402 V2 exact adapter (ADR-0010).
 *
 * When facilitator URL + controlled signer (`PAYMENT_SIGNER_MODE=env` +
 * `PAYMENT_SIGNER_PRIVATE_KEY`) + PaymentManager address are configured,
 * signs a bound exact payload and settles via the facilitator.
 * Never logs private keys. Default demo path remains stub.
 */
@Injectable()
export class X402SandboxPaymentAdapter implements PaymentPort {
  private testGateway: {
    payloadFactory: X402PayloadFactory;
    facilitator: X402FacilitatorGateway;
  } | null = null;

  constructor(
    private readonly config: ConfigService,
    @Inject(PAYMENT_AUTHORIZATION_PORT)
    private readonly authorizations: PaymentAuthorizationPort,
  ) {}

  /** Test-only override of x402 client/facilitator wiring. */
  useTestGateway(gateway: {
    payloadFactory: X402PayloadFactory;
    facilitator: X402FacilitatorGateway;
  }): void {
    this.testGateway = gateway;
  }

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

    if (!input.payTo || !input.assetAddress) {
      return {
        outcome: 'FAILED',
        settlementReference: null,
        failureDetail: 'x402 settle requires resolved payTo and assetAddress',
      };
    }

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
    if (signerMode === 'kms') {
      return {
        outcome: 'FAILED',
        settlementReference: null,
        failureDetail: 'PAYMENT_SIGNER_MODE=kms is not enabled in this build',
      };
    }
    if (signerMode !== 'env') {
      return {
        outcome: 'FAILED',
        settlementReference: null,
        failureDetail:
          'controlled payment signer not configured (set PAYMENT_SIGNER_MODE=env)',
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

    try {
      const { payloadFactory, facilitator } =
        this.resolveGateway(facilitatorUrl);
      return await settleBoundPaymentViaFacilitator({
        input: {
          paymentRequestId: input.paymentRequestId,
          amountBaseUnits: input.amountBaseUnits,
          network: input.network,
          payTo: input.payTo,
          assetAddress: input.assetAddress,
        },
        payloadFactory,
        facilitator,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        outcome: 'FAILED',
        settlementReference: null,
        failureDetail: message.replace(/0x[a-fA-F0-9]{64}/g, '0x[redacted]'),
      };
    }
  }

  private resolveGateway(facilitatorUrl: string): {
    payloadFactory: X402PayloadFactory;
    facilitator: X402FacilitatorGateway;
  } {
    if (this.testGateway) {
      return this.testGateway;
    }

    const privateKey = this.config
      .get<string>('PAYMENT_SIGNER_PRIVATE_KEY')
      ?.trim();
    if (!privateKey) {
      throw new Error(
        'PAYMENT_SIGNER_PRIVATE_KEY is required when PAYMENT_SIGNER_MODE=env',
      );
    }
    if (!/^0x[a-fA-F0-9]{64}$/.test(privateKey)) {
      throw new Error(
        'PAYMENT_SIGNER_PRIVATE_KEY must be a 0x-prefixed 32-byte hex key',
      );
    }

    const account = privateKeyToAccount(privateKey as `0x${string}`);
    const rpcUrl = this.config.get<string>('BLOCKCHAIN_RPC_URL')?.trim();
    const client = new x402Client().register(
      'eip155:*',
      new ExactEvmScheme(account, rpcUrl ? { rpcUrl } : undefined),
    );

    const facilitator = new HTTPFacilitatorClient({ url: facilitatorUrl });
    return {
      payloadFactory: {
        createPaymentPayload: (paymentRequired) =>
          client.createPaymentPayload(paymentRequired),
      },
      facilitator,
    };
  }
}
