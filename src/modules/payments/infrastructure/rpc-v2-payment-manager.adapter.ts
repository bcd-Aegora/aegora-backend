import { Injectable } from '@nestjs/common';
import { AppError } from '../../../app/errors/app-error';
import { ErrorCodes } from '../../../app/errors/error-codes';
import {
  ChainConfigError,
  ChainRevertError,
  ChainUncertainError,
} from '../../../infrastructure/blockchain/chain.errors';
import { toPaymentManagerV2Input } from '../../../infrastructure/blockchain/v2/payment-manager-v2-input';
import type {
  PaymentManagerAuthorizeInput,
  PaymentManagerBoundFields,
  PaymentManagerPort,
} from '../ports/payment-manager.port';
import { PaymentV2Gateway } from './payment-v2.gateway';

/** Revert names from `AegoraPaymentManager` (V2) that map to API error codes. */
const REPLAY_REVERT = /PaymentIdAlreadyUsed/;
const EXPIRED_REVERT = /AuthorizationExpired|AlreadyExpired/;
const SETUP_REVERT =
  /AgentNotActive|ProviderNotActive|PayToMismatch|AssetNotAllowed|HookNotAllowed|PolicyNotLive|PolicyMismatch|WorkspaceMismatch|LimitNotConfigured|HardLimitExceeded|ApprovalPolicyMissing|NotWorkspaceApprover|ApprovalsRequired/;

/**
 * On-chain Protocol V2 `AegoraPaymentManager`, selected by `PAYMENT_MANAGER_MODE=rpc-v2`.
 *
 * `authorize` always includes approvals, and `requiresApproval` defaults to true when the
 * caller omits it. Settlement happens in `SpendVault.executePayment`, so `consume` is a no-op here.
 */
@Injectable()
export class RpcV2PaymentManagerAdapter implements PaymentManagerPort {
  constructor(private readonly gateway: PaymentV2Gateway) {}

  mode(): string {
    return 'rpc-v2';
  }

  async authorize(input: PaymentManagerAuthorizeInput): Promise<void> {
    try {
      const { manager } = await this.gateway.get();
      await manager.authorize(toPaymentManagerV2Input(input));
    } catch (error) {
      throw toAppError(error, 'authorize');
    }
  }

  async isReady(fields: PaymentManagerBoundFields): Promise<boolean> {
    try {
      const { manager } = await this.gateway.get();
      return await manager.isReadyForSettlement({
        paymentId: fields.paymentId,
        agentId: fields.agentId,
        payTo: fields.payTo,
        asset: fields.assetAddress,
        amountBaseUnits: BigInt(fields.amountBaseUnits),
      });
    } catch (error) {
      throw toAppError(error, 'isReady');
    }
  }

  /** Nothing to send: `SpendVault.executePayment` consumes the authorization in the same transaction. */
  async consume(): Promise<void> {}
}

function toAppError(error: unknown, op: string): AppError {
  if (error instanceof AppError) {
    return error;
  }
  if (error instanceof ChainConfigError) {
    return new AppError(
      ErrorCodes.PAYMENT_MANAGER_DENIED,
      `PaymentManager rpc-v2 is not configured: ${error.message}`,
      501,
    );
  }
  if (error instanceof ChainUncertainError) {
    return new AppError(
      ErrorCodes.PAYMENT_MANAGER_DENIED,
      `PaymentManager ${op} outcome unknown. Retry the same payment: the write is idempotent.`,
      502,
    );
  }
  if (error instanceof ChainRevertError) {
    const { reason } = error;
    const code = REPLAY_REVERT.test(reason)
      ? ErrorCodes.PAYMENT_MANAGER_REPLAY
      : EXPIRED_REVERT.test(reason)
        ? ErrorCodes.PAYMENT_MANAGER_EXPIRED
        : ErrorCodes.PAYMENT_MANAGER_DENIED;
    const hint = SETUP_REVERT.test(reason)
      ? '. Check the on-chain registry setup for this agent, provider, asset, policy and approvers'
      : '';
    return new AppError(
      code,
      `PaymentManager ${op} rejected: ${reason}${hint}`,
      409,
    );
  }
  const message = error instanceof Error ? error.message : String(error);
  return new AppError(
    ErrorCodes.PAYMENT_MANAGER_DENIED,
    `PaymentManager ${op} failed: ${redact(message)}`,
    502,
  );
}

/** Hides key-shaped values and URLs, which can carry RPC credentials. */
function redact(message: string): string {
  return message
    .replace(/0x[a-fA-F0-9]{64}/g, '0x[redacted]')
    .replace(/https?:\/\/\S+/gi, '[url redacted]');
}
