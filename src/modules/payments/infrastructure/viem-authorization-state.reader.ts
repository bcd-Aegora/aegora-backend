import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createPublicClient, http, parseAbi } from 'viem';
import { X402_USDC } from '../domain/x402-service';
import type { AuthorizationStateReader } from '../ports/x402-service.ports';

const ABI = parseAbi([
  'function authorizationState(address authorizer, bytes32 nonce) view returns (bool)',
]);

type ReadClient = {
  getChainId(): Promise<number>;
  getBlock(): Promise<{ number: bigint; timestamp: bigint }>;
  readContract(args: never): Promise<unknown>;
};

export async function readAuthorizationState(
  client: ReadClient,
  payer: string,
  nonce: string,
): Promise<{ used: boolean; blockTime: Date }> {
  if ((await client.getChainId()) !== 84532) {
    throw new Error('BLOCKCHAIN_RPC_URL is not chain 84532');
  }
  const block = await client.getBlock();
  const used = await client.readContract({
    address: X402_USDC,
    abi: ABI,
    functionName: 'authorizationState',
    args: [payer, nonce],
    blockNumber: block.number,
  } as never);
  return {
    used: used === true,
    blockTime: new Date(Number(block.timestamp) * 1000),
  };
}

@Injectable()
export class ViemAuthorizationStateReader implements AuthorizationStateReader {
  constructor(private readonly config: ConfigService) {}

  read(payer: string, nonce: string) {
    const url = this.config.get<string>('BLOCKCHAIN_RPC_URL')?.trim();
    if (!url) return Promise.reject(new Error('BLOCKCHAIN_RPC_URL is not set'));
    const client = createPublicClient({ transport: http(url) });
    return readAuthorizationState(
      client as unknown as ReadClient,
      payer,
      nonce,
    );
  }
}
