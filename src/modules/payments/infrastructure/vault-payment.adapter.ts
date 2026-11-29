import { Inject, Injectable } from '@nestjs/common';
import {
  ChainRevertError,
  ChainUncertainError,
} from '../../../infrastructure/blockchain/chain.errors';
import {
  CHAIN_PORT,
  type ChainPort,
  type ChainWriteResult,
} from '../../../infrastructure/blockchain/chain.port';
import type {
  PaymentExecuteInput,
  PaymentExecuteResult,
  PaymentPort,
} from '../ports/payment.port';
import {
  PAYMENT_AUTHORIZATION_PORT,
  type PaymentAuthorizationPort,
} from '../ports/payment-authorization.port';

/** `AegoraPaymentManager.AuthStatus.Consumed`. */
const CONSUMED = 2;

/**
 * Pays from the agent's SpendVault balance. The transfer and the consumption of
 * the on-chain authorization happen in one transaction.
 *
 * `FAILED` is only returned when the chain shows nothing was paid. Anything
 * that cannot be established is `UNKNOWN`.
 */
@Injectable()
export class VaultPaymentAdapter implements PaymentPort {
  constructor(
    @Inject(CHAIN_PORT) private readonly chain: ChainPort,
    @Inject(PAYMENT_AUTHORIZATION_PORT)
    private readonly authorizations: PaymentAuthorizationPort,
  ) {}

  async execute(input: PaymentExecuteInput): Promise<PaymentExecuteResult> {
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
      input.now ?? new Date(),
    );

    const { payTo } = input;
    if (!payTo) {
      return failed('No payment recipient was resolved');
    }
    const pay = () =>
      this.chain.executePayment(
        input.paymentRequestId,
        input.agentId,
        payTo,
        BigInt(input.amountBaseUnits),
      );

    try {
      return settled(await pay());
    } catch (error) {
      if (!(error instanceof ChainRevertError)) {
        return unknown(error);
      }
      // Our transaction was rejected, but another attempt may have paid first.
      try {
        const authorization = await this.chain.getAuthorization(
          input.paymentRequestId,
        );
        if (authorization.status === CONSUMED) {
          return settled(await pay());
        }
      } catch (lookupError) {
        return unknown(lookupError);
      }
      return failed(`SpendVault rejected the payment: ${error.reason}`);
    }
  }
}

function settled(result: ChainWriteResult): PaymentExecuteResult {
  if (!result.txHash) {
    return {
      outcome: 'UNKNOWN',
      settlementReference: null,
      failureDetail:
        'The authorization is used on chain, but no matching vault payment was found',
    };
  }
  return {
    outcome: 'SETTLED',
    settlementReference: result.txHash,
    failureDetail: null,
  };
}

function failed(detail: string): PaymentExecuteResult {
  return {
    outcome: 'FAILED',
    settlementReference: null,
    failureDetail: detail,
  };
}

function unknown(error: unknown): PaymentExecuteResult {
  const txHash =
    error instanceof ChainUncertainError ? (error.txHash ?? null) : null;
  return {
    outcome: 'UNKNOWN',
    settlementReference: txHash,
    failureDetail:
      'Payment outcome unknown: check the chain before paying again',
  };
}
