import { Inject, Injectable } from '@nestjs/common';
import { AppError } from '../../../app/errors/app-error';
import { ErrorCodes } from '../../../app/errors/error-codes';
import {
  ChainDisabledError,
  ChainRevertError,
  ChainUncertainError,
} from '../../../infrastructure/blockchain/chain.errors';
import {
  CHAIN_PORT,
  type ChainPort,
  type SettlementTarget,
} from '../../../infrastructure/blockchain/chain.port';
import type {
  PaymentManagerAuthorizeInput,
  PaymentManagerBoundFields,
  PaymentManagerPort,
} from '../ports/payment-manager.port';
import {
  toApprovalRefBytes32,
  toUnixSeconds,
} from './payment-manager-encoding';

/** Local Hardhat chain, which stands in for whatever network a request names. */
const LOCAL_CHAIN_ID = 31337;

/** Contract rejections that mean the chain has not been set up for this payment. */
const SETUP_REASONS =
  /agent not active|provider not active|payTo mismatch|policy (not anchored|hash mismatch|version mismatch|not live)|hard limit exceeded|limit not configured|asset not allowed/i;

/**
 * On-chain AegoraPaymentManager through `CHAIN_PORT` (ADR-0010).
 * The chain adapter owns ids, ABIs, signers and transaction handling; this
 * class binds the payment fields and turns chain failures into API errors.
 */
@Injectable()
export class RpcPaymentManagerAdapter implements PaymentManagerPort {
  constructor(@Inject(CHAIN_PORT) private readonly chain: ChainPort) {}

  mode(): string {
    return 'rpc';
  }

  async authorize(input: PaymentManagerAuthorizeInput): Promise<void> {
    try {
      assertSettlementTarget(await this.chain.getSettlementTarget(), input);
      await this.chain.authorizePayment({
        paymentId: input.paymentId,
        workspaceId: input.workspaceId,
        agentId: input.agentId,
        providerId: input.providerId,
        payTo: input.payTo,
        amountBaseUnits: BigInt(input.amountBaseUnits),
        policyHash: input.policyHash,
        policyVersion: BigInt(input.policyVersion),
        requestFingerprint: input.requestFingerprint,
        approvalRef: toApprovalRefBytes32(input.approvalRef),
        expiresAt: toUnixSeconds(input.expiresAt),
        requiresApproval: input.requiresApproval,
        approvers: input.approvers,
        approverSignatures: input.approverSignatures,
      });
    } catch (error) {
      throw toAppError(error, 'authorize', input.paymentId);
    }
  }

  async isReady(
    fields: PaymentManagerBoundFields,
    _now: Date,
  ): Promise<boolean> {
    try {
      const target = await this.chain.getSettlementTarget();
      if (!sameAddress(target.asset, fields.assetAddress)) {
        return false;
      }
      return await this.chain.isReadyForSettlement(
        fields.paymentId,
        fields.agentId,
        fields.payTo,
        BigInt(fields.amountBaseUnits),
      );
    } catch (error) {
      throw toAppError(error, 'isReady', fields.paymentId);
    }
  }

  /**
   * Nothing to send: `SpendVault.executePayment` consumes the authorization in
   * the same transaction as the transfer, and only the vault may do so.
   */
  async consume(
    _fields: PaymentManagerBoundFields,
    _now: Date,
  ): Promise<void> {}
}

function assertSettlementTarget(
  target: SettlementTarget,
  input: PaymentManagerAuthorizeInput,
): void {
  if (
    target.chainId !== LOCAL_CHAIN_ID &&
    input.network !== `eip155:${target.chainId}`
  ) {
    throw new AppError(
      ErrorCodes.PAYMENT_MANAGER_MISMATCH,
      `Payment is for ${input.network}, but the configured chain is eip155:${target.chainId}`,
      409,
    );
  }
  if (!sameAddress(target.asset, input.assetAddress)) {
    throw new AppError(
      ErrorCodes.PAYMENT_MANAGER_MISMATCH,
      `Payment asset ${input.assetAddress} is not the vault's settlement asset ${target.asset} (check AEGORA_ASSET_ADDRESS_MAP)`,
      409,
    );
  }
}

function sameAddress(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

function toAppError(error: unknown, op: string, paymentId: string): AppError {
  if (error instanceof AppError) {
    return error;
  }
  if (error instanceof ChainDisabledError) {
    return new AppError(
      ErrorCodes.PAYMENT_MANAGER_DENIED,
      'PAYMENT_MANAGER_MODE=rpc needs CHAIN_ADAPTER=ethers, but the chain adapter is disabled',
      501,
    );
  }
  if (error instanceof ChainUncertainError) {
    return new AppError(
      ErrorCodes.PAYMENT_MANAGER_DENIED,
      `PaymentManager ${op} outcome unknown; nothing was paid. Retry the same payment.`,
      502,
    );
  }
  if (error instanceof ChainRevertError) {
    const { reason } = error;
    const code = /paymentId used/i.test(reason)
      ? ErrorCodes.PAYMENT_MANAGER_REPLAY
      : /already expired/i.test(reason)
        ? ErrorCodes.PAYMENT_MANAGER_EXPIRED
        : ErrorCodes.PAYMENT_MANAGER_DENIED;
    const hint = SETUP_REASONS.test(reason)
      ? `. Register this payment's agent, provider and policy on chain (local: npm run chain:setup -- ${paymentId})`
      : '';
    return new AppError(
      code,
      `PaymentManager ${op} rejected: ${reason}${hint}`,
      409,
    );
  }
  const message = error instanceof Error ? error.message : String(error);
  // Defense in depth: never echo anything shaped like key material.
  return new AppError(
    ErrorCodes.PAYMENT_MANAGER_DENIED,
    `PaymentManager ${op} failed: ${message.replace(/0x[a-fA-F0-9]{64}/g, '0x[redacted]')}`,
    502,
  );
}
