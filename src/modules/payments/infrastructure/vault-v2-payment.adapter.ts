import { Inject, Injectable } from '@nestjs/common';
import type { PaymentV2Adapters } from '../../../infrastructure/blockchain/v2/payment-v2.factory';
import { AUTH_STATUS } from '../../../infrastructure/blockchain/v2/payment-manager-v2.adapter';
import {
  ChainRevertError,
  ChainUncertainError,
} from '../../../infrastructure/blockchain/chain.errors';
import type {
  PaymentExecuteInput,
  PaymentExecuteResult,
  PaymentOutcomeQuery,
  PaymentPort,
} from '../ports/payment.port';
import {
  PAYMENT_AUTHORIZATION_PORT,
  type PaymentAuthorizationPort,
} from '../ports/payment-authorization.port';
import { PaymentV2Gateway } from './payment-v2.gateway';

/**
 * Pays from the agent's SpendVault balance on Protocol V2 (`PAYMENT_MANAGER_MODE=rpc-v2`).
 * The transfer and the consumption of the authorization happen in one transaction.
 *
 * `FAILED` is only returned when the chain shows nothing was paid. Anything that cannot be
 * established, including a config failure, is `UNKNOWN`. A config failure can follow a
 * transaction that did go through, so it is never reported as a clean failure.
 */
@Injectable()
export class VaultV2PaymentAdapter implements PaymentPort {
  constructor(
    private readonly gateway: PaymentV2Gateway,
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

    const { payTo, assetAddress } = input;
    if (!payTo) {
      return failed('No payment recipient was resolved');
    }
    if (!assetAddress) {
      return failed('No settlement asset address was resolved');
    }

    let adapters: PaymentV2Adapters;
    try {
      adapters = await this.gateway.get();
    } catch (error) {
      return unknown(error);
    }

    const execution = {
      paymentId: input.paymentRequestId,
      agentId: input.agentId,
      asset: assetAddress,
      payTo,
      amountBaseUnits: BigInt(input.amountBaseUnits),
    };

    try {
      return settled(await adapters.vault.executePayment(execution));
    } catch (error) {
      if (!(error instanceof ChainRevertError)) {
        return unknown(error);
      }
      // Our transaction was rejected, but another attempt may have paid first.
      try {
        const authorization = await adapters.manager.getAuthorization(
          input.paymentRequestId,
        );
        if (authorization.status === AUTH_STATUS.CONSUMED) {
          // Read-only: look up the original transfer, never send a second one.
          return settled(await adapters.vault.findExecution(execution));
        }
      } catch (lookupError) {
        return unknown(lookupError);
      }
      return failed(`SpendVault rejected the payment: ${error.reason}`);
    }
  }

  async findOutcome(query: PaymentOutcomeQuery): Promise<PaymentExecuteResult> {
    try {
      const adapters = await this.gateway.get();
      // Read the clock before the authorization: once the chain passes expiry, no later block can consume it.
      const chainTime = await adapters.latestBlockTimestamp();
      const authorization = await adapters.manager.getAuthorization(
        query.paymentRequestId,
      );
      if (authorization.status === AUTH_STATUS.CONSUMED) {
        return settled(
          await adapters.vault.findExecution({
            paymentId: query.paymentRequestId,
            agentId: query.agentId,
            asset: authorization.asset,
            payTo: authorization.payTo,
            amountBaseUnits: BigInt(query.amountBaseUnits),
          }),
        );
      }
      if (authorization.status === AUTH_STATUS.REVOKED) {
        return failed('The authorization was revoked on chain before payment');
      }
      if (
        authorization.status === AUTH_STATUS.AUTHORIZED &&
        chainTime > authorization.expiresAt
      ) {
        return failed('The authorization expired on chain without payment');
      }
      return unknown(null);
    } catch (error) {
      return unknown(error);
    }
  }
}

function settled(result: { txHash: string | null }): PaymentExecuteResult {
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
