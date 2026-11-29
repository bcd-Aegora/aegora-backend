import { ConfigService } from '@nestjs/config';
import { ReadinessSkippedError } from '../../modules/health/readiness-probe';
import { BlockchainRpcReadinessProbe } from './blockchain-rpc-readiness.probe';

describe('BlockchainRpcReadinessProbe', () => {
  it('skips when BLOCKCHAIN_RPC_URL is unset', async () => {
    const probe = new BlockchainRpcReadinessProbe({
      get: () => undefined,
    } as unknown as ConfigService);

    await expect(probe.ping()).rejects.toBeInstanceOf(ReadinessSkippedError);
    expect(probe.kind).toBe('info');
    expect(probe.name).toBe('blockchain_rpc');
  });
});
