/** Test networks only: Base Sepolia and a local Hardhat or Anvil chain. */
export const TESTNET_NETWORKS = ['eip155:84532', 'eip155:31337'] as const;

export type McpConfig = {
  apiUrl: string;
  apiKey: string;
  workspaceId: string;
  agentId: string;
  network: string;
  asset: string;
};

/**
 * Everything that identifies who pays and on which chain comes from the
 * operator's environment, so a prompt-injected model cannot change it.
 */
export function readConfig(env: Record<string, string | undefined>): McpConfig {
  const required = (name: string): string => {
    const value = env[name]?.trim();
    if (!value) throw new Error(`Set ${name}`);
    return value;
  };

  const apiUrl = required('AEGORA_API_URL');
  const url = new URL(apiUrl);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
    throw new Error('AEGORA_API_URL must use https unless it is on localhost');
  }

  const network = env.AEGORA_NETWORK?.trim() || TESTNET_NETWORKS[0];
  if (!(TESTNET_NETWORKS as readonly string[]).includes(network)) {
    throw new Error(
      `AEGORA_NETWORK must be a test network: ${TESTNET_NETWORKS.join(', ')}`,
    );
  }

  return {
    apiUrl,
    apiKey: required('AEGORA_API_KEY'),
    workspaceId: required('AEGORA_WORKSPACE_ID'),
    agentId: required('AEGORA_AGENT_ID'),
    network,
    asset: env.AEGORA_ASSET?.trim() || 'USDC',
  };
}
