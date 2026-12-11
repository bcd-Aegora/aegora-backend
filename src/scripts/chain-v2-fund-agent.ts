/**
 * TESTNET ONLY. Deposits tokens into one agent's AegoraSpendVault balance and
 * sets its daily limit, so the agent's ALLOW payments can settle under
 * PAYMENT_MANAGER_MODE=rpc-v2. Run it on your own machine: the API never holds
 * the Fund Manager key.
 *
 *   npm run build
 *   npm run chain:v2-fund-agent -- --agent=<agent id> --deposit=5 --daily-limit=5 [--dry-run]
 *
 * Amounts are whole-token decimals (5 = 5 USDC, 0.25 = 0.25 USDC). Either flag
 * may be left out. --dry-run prints the checks and the plan and sends nothing.
 *
 * Reads only process.env (never .env), so set these in the shell for the run:
 *   BLOCKCHAIN_RPC_URL, CHAIN_ID (84532 or 31337), AEGORA_DEPLOYMENT_MANIFEST_PATH,
 *   V2_FUND_MANAGER_PRIVATE_KEY (FUND_MANAGER_ROLE on AegoraSpendVault; holds the tokens and gas).
 * Optional: V2_FUND_ASSET, the token address (default Base Sepolia USDC; required on 31337).
 *
 * Every check runs before the first write. The key's value is never printed.
 */
import { JsonRpcProvider, Wallet, ethers } from 'ethers';
import path from 'node:path';
import {
  VaultFunding,
  parseTokenAmount,
  type VaultFundingRequest,
  type VaultFundingState,
} from '../infrastructure/blockchain/v2/vault-funding';
import { loadProtocolV2Manifest } from '../infrastructure/blockchain/v2-manifest';

const NETWORKS: Record<
  number,
  { label: string; defaultAsset: string | null; explorer: string | null }
> = {
  84532: {
    label: 'Base Sepolia',
    defaultAsset: '0x036CbD53842c5426634e7929541eC2318f3dCF7e',
    explorer: 'https://sepolia.basescan.org',
  },
  31337: { label: 'local Anvil', defaultAsset: null, explorer: null },
};

const KEY_PATTERN = /^0x[0-9a-fA-F]{64}$/;

type Args = {
  agentId: string;
  deposit: string | null;
  dailyLimit: string | null;
  dryRun: boolean;
};

function parseArgs(argv: string[]): Args {
  const flag = (name: string) => {
    const match = argv.find((arg) => arg.startsWith(`--${name}=`));
    return match ? match.slice(name.length + 3) : null;
  };
  const known = ['--agent=', '--deposit=', '--daily-limit=', '--dry-run'];
  const unknown = argv.filter(
    (arg) =>
      !known.some((k) => arg === k || (k.endsWith('=') && arg.startsWith(k))),
  );
  if (unknown.length > 0) {
    throw new Error(`Unknown argument(s): ${unknown.join(' ')}`);
  }
  const agentId = flag('agent')?.trim();
  if (!agentId) {
    throw new Error(
      'Give the agent: --agent=<agent id from the console or API>',
    );
  }
  return {
    agentId,
    deposit: flag('deposit'),
    dailyLimit: flag('daily-limit'),
    dryRun: argv.includes('--dry-run'),
  };
}

function readEnv(env: NodeJS.ProcessEnv) {
  const value = (name: string) => env[name]?.trim() ?? '';
  const missing = [
    'BLOCKCHAIN_RPC_URL',
    'CHAIN_ID',
    'AEGORA_DEPLOYMENT_MANIFEST_PATH',
    'V2_FUND_MANAGER_PRIVATE_KEY',
  ].filter((name) => !value(name));
  if (missing.length > 0) {
    throw new Error(`Set these in the shell first: ${missing.join(', ')}`);
  }
  const chainId = Number(value('CHAIN_ID'));
  const network = NETWORKS[chainId];
  if (!network) {
    throw new Error(
      `Refusing to run: CHAIN_ID must be 84532 (Base Sepolia) or 31337 (local Anvil), not ${value('CHAIN_ID')}`,
    );
  }
  const key = value('V2_FUND_MANAGER_PRIVATE_KEY');
  if (!KEY_PATTERN.test(key)) {
    throw new Error(
      'V2_FUND_MANAGER_PRIVATE_KEY must be 0x followed by 64 hex characters',
    );
  }
  const assetText = value('V2_FUND_ASSET') || network.defaultAsset;
  if (!assetText || !ethers.isAddress(assetText)) {
    throw new Error(
      chainId === 31337
        ? 'Set V2_FUND_ASSET to the local mock token address'
        : 'V2_FUND_ASSET must be a token address',
    );
  }
  return {
    rpcUrl: value('BLOCKCHAIN_RPC_URL'),
    chainId,
    network,
    manifestPath: path.resolve(value('AEGORA_DEPLOYMENT_MANIFEST_PATH')),
    key,
    asset: ethers.getAddress(assetText),
  };
}

function printState(state: VaultFundingState, agentId: string): void {
  const amount = (value: bigint) =>
    `${ethers.formatUnits(value, state.decimals)} ${state.symbol}`;
  console.log(`Agent ${agentId}`);
  console.log(
    `  Registry status:   ${state.agentStatus}${state.revokedLocally ? ' (revoked in vault)' : ''}`,
  );
  console.log(`  Vault balance:     ${amount(state.agentBalance)}`);
  console.log(
    `  Daily limit:       ${amount(state.dailyLimit)} (spent today ${amount(state.spentToday)})`,
  );
  console.log(`Fund manager ${state.fundManager}`);
  console.log(
    `  FUND_MANAGER_ROLE: ${state.hasFundManagerRole ? 'yes' : 'NO'}`,
  );
  console.log(
    `  Holds:             ${amount(state.tokenBalance)}, ${ethers.formatEther(state.gasBalance)} ETH`,
  );
}

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  const env = readEnv(process.env);
  const manifest = loadProtocolV2Manifest(env.manifestPath);
  if (manifest.chainId !== env.chainId) {
    throw new Error(
      `The manifest is for chain ${manifest.chainId}, but CHAIN_ID is ${env.chainId}`,
    );
  }
  const provider = new JsonRpcProvider(env.rpcUrl, env.chainId, {
    staticNetwork: true,
    // No request cache: a nonce read cached across a fast receipt reuses the nonce.
    cacheTimeout: -1,
  });
  try {
    const actual = Number((await provider.send('eth_chainId', [])) as string);
    if (actual !== env.chainId) {
      throw new Error(
        `BLOCKCHAIN_RPC_URL serves chain ${actual}, but CHAIN_ID is ${env.chainId}`,
      );
    }
    const funding = new VaultFunding(
      provider,
      new Wallet(env.key, provider),
      manifest,
    );

    console.log(
      `${env.network.label}: funding through vault ${manifest.contracts.AegoraSpendVault}`,
    );
    const state = await funding.inspect(args.agentId, env.asset);
    printState(state, args.agentId);

    const request: VaultFundingRequest = {
      agentId: args.agentId,
      asset: env.asset,
      deposit: args.deposit
        ? parseTokenAmount(args.deposit, state.decimals)
        : 0n,
      dailyLimit:
        args.dailyLimit === null
          ? null
          : parseTokenAmount(args.dailyLimit, state.decimals),
    };
    const problems = VaultFunding.problems(request, state);
    if (problems.length > 0) {
      console.error('\nRefusing to send anything:');
      for (const problem of problems) console.error(`  - ${problem}`);
      return 1;
    }
    if (request.dailyLimit === null && state.dailyLimit === 0n) {
      console.log(
        '\nNote: the daily limit is 0, so the agent cannot spend this deposit until you set --daily-limit.',
      );
    }

    const steps = VaultFunding.steps(request, state);
    console.log(
      `\nPlan: ${steps.length > 0 ? steps.join(', ') : 'nothing to change'}`,
    );
    if (args.dryRun || steps.length === 0) {
      if (args.dryRun) console.log('Dry run: nothing sent.');
      return 0;
    }

    await funding.execute(request, steps, (step, hash) => {
      const link = env.network.explorer
        ? `${env.network.explorer}/tx/${hash}`
        : hash;
      console.log(`  ${step}: ${link}`);
    });
    console.log('\nAfter:');
    printState(await funding.inspect(args.agentId, env.asset), args.agentId);
    return 0;
  } finally {
    provider.destroy();
  }
}

main()
  .then((code) => process.exit(code))
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
