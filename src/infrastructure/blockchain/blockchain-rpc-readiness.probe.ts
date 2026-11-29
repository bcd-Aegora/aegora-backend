import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JsonRpcProvider } from 'ethers';
import {
  ReadinessSkippedError,
  type ReadinessProbe,
} from '../../modules/health/readiness-probe';

/**
 * Informational only: missing BLOCKCHAIN_RPC_URL → skipped (does not fail ready).
 * When set, pings eth_blockNumber without claiming PaymentManager/registry health.
 */
@Injectable()
export class BlockchainRpcReadinessProbe implements ReadinessProbe {
  readonly name = 'blockchain_rpc';
  readonly kind = 'info' as const;

  constructor(private readonly config: ConfigService) {}

  async ping(): Promise<void> {
    const rpcUrl = this.config.get<string>('BLOCKCHAIN_RPC_URL')?.trim();
    if (!rpcUrl) {
      throw new ReadinessSkippedError('BLOCKCHAIN_RPC_URL not set');
    }
    const provider = new JsonRpcProvider(rpcUrl);
    try {
      await provider.getBlockNumber();
    } finally {
      provider.destroy();
    }
  }
}
