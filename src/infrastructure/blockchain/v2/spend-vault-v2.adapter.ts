import { Contract, ethers } from 'ethers';
import type { ChainWriteResult } from '../chain.port';
import type { ProtocolV2Writer } from './protocol-v2-writer';
import { toAgentBytes32, toPaymentBytes32 } from './v2-ids';

const CONTRACT = 'AegoraSpendVault';
const EXECUTE_FN = 'executePayment';

/** `IAegoraPaymentManager.AuthStatus.Consumed`. */
const CONSUMED = 2;

export type SpendVaultExecution = {
  paymentId: string;
  agentId: string;
  /** ERC-20 contract address of the authorized asset. */
  asset: string;
  payTo: string;
  amountBaseUnits: bigint;
};

/**
 * Multi-asset `AegoraSpendVault` writes and reads (V2 signature with `asset` and hook fields).
 *
 * This slice never sets a hook: `hook` is zero and `hookData` is empty. The vault itself
 * rejects hook data without a hook, so an escrow path must be added explicitly later.
 *
 * If the authorization is already consumed, `executePayment` only looks up the original event.
 * It never sends a second transfer.
 */
export class SpendVaultV2Adapter {
  constructor(
    private readonly vault: Contract,
    private readonly manager: Contract,
    private readonly writer: ProtocolV2Writer,
  ) {}

  async executePayment(input: SpendVaultExecution): Promise<ChainWriteResult> {
    const execution = normalizeExecution(input);
    if (await this.isConsumed(execution.paymentId)) {
      return this.findExecution(input);
    }
    return this.writer.send(this.vault, CONTRACT, EXECUTE_FN, [
      execution.paymentId,
      execution.agentId,
      execution.asset,
      execution.payTo,
      execution.amountBaseUnits,
      ethers.ZeroAddress,
      '0x',
    ]);
  }

  /** Read-only: the original `PaymentExecuted` event for an execution, if one exists. */
  async findExecution(input: SpendVaultExecution): Promise<ChainWriteResult> {
    const execution = normalizeExecution(input);
    return this.writer.findEvent(
      this.vault,
      'PaymentExecuted',
      [
        execution.paymentId,
        execution.agentId,
        ethers.zeroPadValue(execution.asset, 32),
      ],
      (args) =>
        String(args.payTo).toLowerCase() === execution.payTo.toLowerCase() &&
        BigInt(args.amount) === execution.amountBaseUnits,
    );
  }

  async balanceOf(input: { agentId: string; asset: string }): Promise<bigint> {
    return BigInt(
      await this.vault.balanceOf(
        toAgentBytes32(input.agentId),
        ethers.getAddress(input.asset),
      ),
    );
  }

  private async isConsumed(paymentId: string): Promise<boolean> {
    const auth = await this.manager.getAuthorization(paymentId);
    return Number(auth.status) === CONSUMED;
  }
}

function normalizeExecution(input: SpendVaultExecution): {
  paymentId: string;
  agentId: string;
  asset: string;
  payTo: string;
  amountBaseUnits: bigint;
} {
  if (input.amountBaseUnits <= 0n) {
    throw new Error('amountBaseUnits must be positive');
  }
  return {
    paymentId: toPaymentBytes32(input.paymentId),
    agentId: toAgentBytes32(input.agentId),
    asset: ethers.getAddress(input.asset),
    payTo: ethers.getAddress(input.payTo),
    amountBaseUnits: input.amountBaseUnits,
  };
}
