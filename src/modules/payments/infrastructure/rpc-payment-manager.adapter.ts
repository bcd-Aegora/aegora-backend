import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Contract, JsonRpcProvider, Wallet } from 'ethers';
import { AppError } from '../../../app/errors/app-error';
import { ErrorCodes } from '../../../app/errors/error-codes';
import { AEGORA_PAYMENT_MANAGER_ABI } from '../../../infrastructure/blockchain/abis/aegora-payment-manager.abi';
import type {
  PaymentManagerAuthorizeInput,
  PaymentManagerBoundFields,
  PaymentManagerPort,
} from '../ports/payment-manager.port';
import {
  toApprovalRefBytes32,
  toBytes32Id,
  toUnixSeconds,
} from './payment-manager-encoding';

export type PaymentManagerEthersHandles = {
  reader: {
    isReadyForSettlement(
      paymentId: string,
      agentId: string,
      payTo: string,
      asset: string,
      amount: bigint,
    ): Promise<boolean>;
  };
  authorizer: {
    authorize(
      paymentId: string,
      agentId: string,
      payTo: string,
      asset: string,
      amount: bigint,
      policyHash: string,
      policyVersion: bigint,
      approvalRef: string,
      expiresAt: bigint,
    ): Promise<{ wait(): Promise<unknown> }>;
  };
  settler: {
    consume(
      paymentId: string,
      agentId: string,
      payTo: string,
      asset: string,
      amount: bigint,
    ): Promise<{ wait(): Promise<unknown> }>;
  };
};

/**
 * RPC-backed AegoraPaymentManager client (ADR-0010).
 * Requires BLOCKCHAIN_RPC_URL, AEGORA_PAYMENT_MANAGER_ADDRESS, and
 * PAYMENT_AUTHORIZER_PRIVATE_KEY (never logged). Settler key defaults to authorizer.
 */
@Injectable()
export class RpcPaymentManagerAdapter implements PaymentManagerPort {
  private handles: PaymentManagerEthersHandles | null = null;
  private injectedHandles: PaymentManagerEthersHandles | null = null;

  constructor(private readonly config: ConfigService) {}

  /** Test-only seam for mocked contract handles. */
  useHandles(handles: PaymentManagerEthersHandles): void {
    this.injectedHandles = handles;
  }

  mode(): string {
    return 'rpc';
  }

  async authorize(input: PaymentManagerAuthorizeInput): Promise<void> {
    const { authorizer } = await this.getHandles();
    try {
      const tx = await authorizer.authorize(
        toBytes32Id(input.paymentId),
        toBytes32Id(input.agentId),
        input.payTo,
        input.assetAddress,
        BigInt(input.amountBaseUnits),
        toBytes32Id(input.policyHash),
        BigInt(input.policyVersion),
        toApprovalRefBytes32(input.approvalRef),
        toUnixSeconds(input.expiresAt),
      );
      await tx.wait();
    } catch (err) {
      throw mapRpcError(err, 'authorize');
    }
  }

  async isReady(
    fields: PaymentManagerBoundFields,
    _now: Date,
  ): Promise<boolean> {
    const { reader } = await this.getHandles();
    try {
      return await reader.isReadyForSettlement(
        toBytes32Id(fields.paymentId),
        toBytes32Id(fields.agentId),
        fields.payTo,
        fields.assetAddress,
        BigInt(fields.amountBaseUnits),
      );
    } catch (err) {
      throw mapRpcError(err, 'isReadyForSettlement');
    }
  }

  async consume(
    fields: PaymentManagerBoundFields,
    _now: Date,
  ): Promise<void> {
    const { settler } = await this.getHandles();
    try {
      const tx = await settler.consume(
        toBytes32Id(fields.paymentId),
        toBytes32Id(fields.agentId),
        fields.payTo,
        fields.assetAddress,
        BigInt(fields.amountBaseUnits),
      );
      await tx.wait();
    } catch (err) {
      throw mapRpcError(err, 'consume');
    }
  }

  private async getHandles(): Promise<PaymentManagerEthersHandles> {
    if (this.injectedHandles) {
      return this.injectedHandles;
    }
    if (this.handles) {
      return this.handles;
    }
    this.handles = createEthersHandles(this.config);
    return this.handles;
  }
}

function createEthersHandles(config: ConfigService): PaymentManagerEthersHandles {
  const rpcUrl = required(config, 'BLOCKCHAIN_RPC_URL');
  const address = required(config, 'AEGORA_PAYMENT_MANAGER_ADDRESS');
  const authorizerKey = required(config, 'PAYMENT_AUTHORIZER_PRIVATE_KEY');
  const settlerKey =
    config.get<string>('PAYMENT_SETTLER_PRIVATE_KEY')?.trim() || authorizerKey;

  // Keys are read for Wallet construction only — never returned or logged.
  const provider = new JsonRpcProvider(rpcUrl);
  const reader = new Contract(address, AEGORA_PAYMENT_MANAGER_ABI, provider);
  const authorizerWallet = new Wallet(authorizerKey, provider);
  const settlerWallet = new Wallet(settlerKey, provider);
  const authorizer = new Contract(
    address,
    AEGORA_PAYMENT_MANAGER_ABI,
    authorizerWallet,
  );
  const settler = new Contract(
    address,
    AEGORA_PAYMENT_MANAGER_ABI,
    settlerWallet,
  );

  return {
    reader: reader as unknown as PaymentManagerEthersHandles['reader'],
    authorizer: authorizer as unknown as PaymentManagerEthersHandles['authorizer'],
    settler: settler as unknown as PaymentManagerEthersHandles['settler'],
  };
}

function required(config: ConfigService, key: string): string {
  const value = config.get<string>(key)?.trim();
  if (!value) {
    throw new AppError(
      ErrorCodes.PAYMENT_MANAGER_DENIED,
      `RPC PaymentManager missing ${key}`,
      501,
    );
  }
  return value;
}

function mapRpcError(err: unknown, op: string): AppError {
  if (err instanceof AppError) {
    return err;
  }
  const message = err instanceof Error ? err.message : String(err);
  // Strip any accidental key material patterns from message (defense in depth).
  const safe = message.replace(/0x[a-fA-F0-9]{64}/g, '0x[redacted]');

  if (/paymentId used/i.test(safe)) {
    return new AppError(
      ErrorCodes.PAYMENT_MANAGER_REPLAY,
      `PaymentManager ${op} replay: paymentId already used`,
      409,
    );
  }
  if (/mismatch/i.test(safe)) {
    return new AppError(
      ErrorCodes.PAYMENT_MANAGER_MISMATCH,
      `PaymentManager ${op} field mismatch`,
      409,
    );
  }
  if (/expired/i.test(safe)) {
    return new AppError(
      ErrorCodes.PAYMENT_MANAGER_EXPIRED,
      `PaymentManager ${op} expired`,
      409,
    );
  }
  return new AppError(
    ErrorCodes.PAYMENT_MANAGER_DENIED,
    `PaymentManager ${op} failed: ${safe}`,
    502,
  );
}
