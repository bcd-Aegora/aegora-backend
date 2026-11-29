export type ChainAdapterMode = 'disabled' | 'fake' | 'ethers';

export type ChainConfig = {
  mode: ChainAdapterMode;
  rpcUrl?: string;
  chainId?: number;
  manifestPath?: string;
  operatorPrivateKey?: string;
  settlementSignerPrivateKey?: string;
};

export function parseChainConfig(config: Record<string, unknown>): ChainConfig {
  const rawMode =
    typeof config.CHAIN_ADAPTER === 'string'
      ? config.CHAIN_ADAPTER
      : 'disabled';
  if (rawMode !== 'disabled' && rawMode !== 'fake' && rawMode !== 'ethers') {
    throw new Error('CHAIN_ADAPTER must be disabled, fake, or ethers');
  }

  return {
    mode: rawMode,
    rpcUrl:
      typeof config.BLOCKCHAIN_RPC_URL === 'string' && config.BLOCKCHAIN_RPC_URL
        ? config.BLOCKCHAIN_RPC_URL
        : undefined,
    chainId:
      typeof config.CHAIN_ID === 'string' && /^\d+$/.test(config.CHAIN_ID)
        ? Number(config.CHAIN_ID)
        : undefined,
    manifestPath:
      typeof config.AEGORA_DEPLOYMENT_MANIFEST_PATH === 'string' &&
      config.AEGORA_DEPLOYMENT_MANIFEST_PATH
        ? config.AEGORA_DEPLOYMENT_MANIFEST_PATH
        : undefined,
    operatorPrivateKey:
      typeof config.OPERATOR_PRIVATE_KEY === 'string' &&
      config.OPERATOR_PRIVATE_KEY
        ? config.OPERATOR_PRIVATE_KEY
        : undefined,
    settlementSignerPrivateKey:
      typeof config.SETTLEMENT_SIGNER_PRIVATE_KEY === 'string' &&
      config.SETTLEMENT_SIGNER_PRIVATE_KEY
        ? config.SETTLEMENT_SIGNER_PRIVATE_KEY
        : undefined,
  };
}
