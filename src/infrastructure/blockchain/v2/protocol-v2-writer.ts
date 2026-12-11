import { Contract, JsonRpcProvider, ethers, type Signer } from 'ethers';
import {
  ChainConfigError,
  ChainRevertError,
  ChainUncertainError,
} from '../chain.errors';
import type { ChainWriteResult } from '../chain.port';

/** Submission failures where the node may have accepted the transaction anyway. */
const UNKNOWN_SUBMISSION_CODES = new Set([
  'NETWORK_ERROR',
  'TIMEOUT',
  'SERVER_ERROR',
  'UNKNOWN_ERROR',
  'ECONNABORTED',
  'ECONNREFUSED',
  'ECONNRESET',
  'EPIPE',
  'ETIMEDOUT',
]);

export type ProtocolV2WriterOptions = {
  provider: JsonRpcProvider;
  signer: Signer;
  /** First block scanned when an idempotent replay looks up the original event. */
  fromBlock: number;
  receiptTimeoutMs?: number;
  /** Blocks per eth_getLogs request. Public RPCs cap the range (Base Sepolia: 200). */
  logRangeBlocks?: number;
};

export const DEFAULT_LOG_RANGE_BLOCKS = 200;

/**
 * Single-signer write pipeline for Protocol V2 contracts.
 *
 * - Writes are serialized per signer so pending nonces never race.
 * - `staticCall` runs before broadcast so reverts surface without spending gas.
 * - Ambiguous submission or receipt outcomes throw `ChainUncertainError`; they are never reported as failed.
 */
export class ProtocolV2Writer {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly options: ProtocolV2WriterOptions) {
    if (!Number.isInteger(options.fromBlock) || options.fromBlock < 0) {
      throw new ChainConfigError('fromBlock must be a non-negative integer');
    }
    const range = options.logRangeBlocks ?? DEFAULT_LOG_RANGE_BLOCKS;
    if (!Number.isInteger(range) || range < 1) {
      throw new ChainConfigError('logRangeBlocks must be a positive integer');
    }
  }

  send(
    contract: Contract,
    contractName: string,
    functionName: string,
    args: unknown[],
  ): Promise<ChainWriteResult> {
    const next = this.queue
      .catch(() => undefined)
      .then(() => this.execute(contract, contractName, functionName, args));
    this.queue = next;
    return next;
  }

  /**
   * Idempotent replay: finds the original event for an already-applied write.
   * Read-only, so it is not serialized behind pending writes.
   */
  async findEvent(
    contract: Contract,
    eventName: string,
    indexedTopics: string[],
    matches: (args: ethers.Result) => boolean,
  ): Promise<ChainWriteResult> {
    const event = contract.interface.getEvent(eventName);
    if (!event) {
      throw new ChainConfigError(`${eventName} event missing from ABI`);
    }
    const address = await contract.getAddress();
    const range = this.options.logRangeBlocks ?? DEFAULT_LOG_RANGE_BLOCKS;
    // Newest window first: a replayed write is usually recent, so this
    // stops after one or two requests instead of scanning from deployment.
    let toBlock = await this.options.provider.getBlockNumber();
    while (toBlock >= this.options.fromBlock) {
      const fromBlock = Math.max(this.options.fromBlock, toBlock - range + 1);
      const logs = await this.options.provider.getLogs({
        address,
        fromBlock,
        toBlock,
        topics: [event.topicHash, ...indexedTopics],
      });
      const match = [...logs].reverse().find((log) => {
        const parsed = contract.interface.parseLog(log);
        return parsed?.name === eventName && matches(parsed.args);
      });
      if (match) {
        return {
          txHash: match.transactionHash,
          blockNumber: match.blockNumber,
          alreadyDone: true,
        };
      }
      toBlock = fromBlock - 1;
    }
    return { txHash: null, blockNumber: 0, alreadyDone: true };
  }

  private async execute(
    contract: Contract,
    contractName: string,
    functionName: string,
    args: unknown[],
  ): Promise<ChainWriteResult> {
    const { provider, signer } = this.options;
    const receiptTimeoutMs = this.options.receiptTimeoutMs ?? 30_000;

    try {
      await contract[functionName].staticCall(...args);
    } catch (error) {
      throw readableRevert(error, contract, contractName, functionName);
    }

    const signerAddress = await signer.getAddress();
    const nonce = await provider.getTransactionCount(signerAddress, 'pending');
    let tx: ethers.ContractTransactionResponse;
    try {
      tx = await contract[functionName](...args, { nonce });
    } catch (error) {
      if (UNKNOWN_SUBMISSION_CODES.has(errorCode(error))) {
        throw new ChainUncertainError('Submission outcome unknown');
      }
      throw readableRevert(error, contract, contractName, functionName);
    }

    let receipt: ethers.ContractTransactionReceipt | null;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      receipt = await Promise.race([
        tx.wait(),
        new Promise<never>((_, reject) => {
          timeout = setTimeout(
            () => reject(new ChainUncertainError('Receipt timeout', tx.hash)),
            receiptTimeoutMs,
          );
        }),
      ]);
    } catch (error) {
      if (error instanceof ChainUncertainError) throw error;
      // ethers rejects wait() for a mined transaction that reverted.
      const mined = (error as { receipt?: { status?: number } }).receipt;
      if (errorCode(error) === 'CALL_EXCEPTION' && mined?.status === 0) {
        throw new ChainRevertError(
          'Transaction reverted',
          contractName,
          functionName,
        );
      }
      throw new ChainUncertainError('Receipt unavailable', tx.hash);
    } finally {
      if (timeout) clearTimeout(timeout);
    }

    if (!receipt) {
      throw new ChainUncertainError('Receipt unavailable', tx.hash);
    }
    if (receipt.status === 0) {
      throw new ChainRevertError(
        'Transaction reverted',
        contractName,
        functionName,
      );
    }
    return {
      txHash: tx.hash,
      blockNumber: receipt.blockNumber,
      alreadyDone: false,
    };
  }
}

function errorCode(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : '';
}

function readableRevert(
  error: unknown,
  contract: Contract,
  contractName: string,
  functionName: string,
): ChainRevertError {
  const anyError = error as {
    data?: unknown;
    error?: { data?: unknown };
    reason?: unknown;
    shortMessage?: unknown;
  } | null;
  let reason = 'Transaction reverted';

  const data = anyError?.data ?? anyError?.error?.data;
  if (typeof data === 'string' && data !== '0x') {
    try {
      const parsed = contract.interface.parseError(data);
      if (parsed) reason = parsed.signature;
    } catch {
      /* keep fallback reason */
    }
  }

  if (typeof anyError?.reason === 'string' && anyError.reason) {
    reason = anyError.reason;
  } else if (
    typeof anyError?.shortMessage === 'string' &&
    anyError.shortMessage
  ) {
    const match = anyError.shortMessage.match(
      /reverted(?: with reason string )?['"]([^'"]+)['"]|reverted with custom error '([^']+)'/,
    );
    reason = match ? (match[1] ?? match[2]) : anyError.shortMessage;
  }
  return new ChainRevertError(reason, contractName, functionName);
}
