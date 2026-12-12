import { ConfigService } from '@nestjs/config';
import { Contract, JsonRpcProvider, Wallet, ethers } from 'ethers';
import path from 'node:path';
import {
  REGISTRY_V2_ABI,
  SPEND_VAULT_V2_ABI,
} from '../infrastructure/blockchain/v2/protocol-v2-abi';
import {
  PAYMENT_APPROVAL_TYPES,
  paymentApprovalDomain,
} from '../infrastructure/blockchain/v2/payment-approval-typed-data';
import { paymentApprovalMessageFor } from '../infrastructure/blockchain/v2/payment-manager-v2.adapter';
import { ProtocolV2Writer } from '../infrastructure/blockchain/v2/protocol-v2-writer';
import { RegistryV2Adapter } from '../infrastructure/blockchain/v2/registry-v2.adapter';
import { toAgentBytes32 } from '../infrastructure/blockchain/v2/v2-ids';
import { loadProtocolV2Manifest } from '../infrastructure/blockchain/v2-manifest';
import { InMemoryPaymentAuthorizationRepository } from '../modules/payments/infrastructure/in-memory-payment-authorization.repository';
import { PaymentV2Gateway } from '../modules/payments/infrastructure/payment-v2.gateway';
import { toPaymentManagerV2Input } from '../infrastructure/blockchain/v2/payment-manager-v2-input';
import { RpcV2PaymentManagerAdapter } from '../modules/payments/infrastructure/rpc-v2-payment-manager.adapter';
import { VaultV2PaymentAdapter } from '../modules/payments/infrastructure/vault-v2-payment.adapter';
import type { PaymentManagerAuthorizeInput } from '../modules/payments/ports/payment-manager.port';

/**
 * TESTNET ONLY. Proves one approved (REVIEW) payment end to end on a Protocol V2 deployment,
 * outside the app: it registers a fresh test agent, provider, policy, limits and approver,
 * funds the agent's vault balance, has the approver sign the EIP-712 PaymentApproval, then
 * authorizes and settles through the same adapters the API uses with PAYMENT_MANAGER_MODE=rpc-v2.
 *
 *   npm run build
 *   npm run chain:v2-proof
 *
 * Reads only process.env (never .env), so set the values in the shell for this run:
 *   BLOCKCHAIN_RPC_URL, CHAIN_ID (84532 or 31337), AEGORA_DEPLOYMENT_MANIFEST_PATH,
 *   PAYMENT_AUTHORIZER_PRIVATE_KEY (AUTHORIZER_ROLE), SETTLEMENT_SIGNER_PRIVATE_KEY (EXECUTOR_ROLE),
 *   V2_PROOF_REGISTRAR_PRIVATE_KEY (REGISTRAR_ROLE), V2_PROOF_FUND_MANAGER_PRIVATE_KEY
 *   (FUND_MANAGER_ROLE, holds the USDC), V2_PROOF_APPROVER_PRIVATE_KEY (any other wallet; signs only).
 * Optional: V2_PROOF_AMOUNT_BASE_UNITS (default 100000 = 0.10 USDC, max 10000000 = 10 USDC),
 *   V2_PROOF_PAY_TO (default: the fund manager, so the USDC comes back), AEGORA_V2_DEPLOYMENT_BLOCK,
 *   V2_PROOF_ASSET (required on 31337: the local mock token).
 *
 * Every write is checked before the first one is sent. Values of keys are never printed.
 */

const NETWORKS: Record<
  number,
  { label: string; usdc: string | null; explorer: string | null }
> = {
  84532: {
    label: 'Base Sepolia',
    usdc: '0x036CbD53842c5426634e7929541eC2318f3dCF7e',
    explorer: 'https://sepolia.basescan.org',
  },
  31337: { label: 'local Anvil', usdc: null, explorer: null },
};

const DEFAULT_AMOUNT = 100_000n;
const MAX_AMOUNT = 10_000_000n;
const POLICY_TTL_SECONDS = 2n * 60n * 60n;
const KEY_PATTERN = /^0x[0-9a-fA-F]{64}$/;
const TOKEN_ABI = [
  'function symbol() view returns (string)',
  'function balanceOf(address account) view returns (uint256)',
  'function approve(address spender, uint256 amount) returns (bool)',
];

type Settings = {
  rpcUrl: string;
  chainId: number;
  manifestPath: string;
  fromBlock: number;
  keys: {
    authorizer: string;
    executor: string;
    registrar: string;
    fundManager: string;
    approver: string;
  };
  amount: bigint;
  payTo: string | null;
  asset: string | null;
};

function readSettings(env: NodeJS.ProcessEnv): Settings {
  const value = (name: string) => env[name]?.trim() ?? '';
  const missing = [
    'BLOCKCHAIN_RPC_URL',
    'CHAIN_ID',
    'AEGORA_DEPLOYMENT_MANIFEST_PATH',
    'PAYMENT_AUTHORIZER_PRIVATE_KEY',
    'SETTLEMENT_SIGNER_PRIVATE_KEY',
    'V2_PROOF_REGISTRAR_PRIVATE_KEY',
    'V2_PROOF_FUND_MANAGER_PRIVATE_KEY',
    'V2_PROOF_APPROVER_PRIVATE_KEY',
  ].filter((name) => !value(name));
  if (missing.length > 0) {
    throw new Error(`Set these in the shell first: ${missing.join(', ')}`);
  }

  const chainId = Number(value('CHAIN_ID'));
  if (!NETWORKS[chainId]) {
    throw new Error(
      `Refusing to run: CHAIN_ID must be 84532 (Base Sepolia) or 31337 (local Anvil), not ${value('CHAIN_ID')}`,
    );
  }

  const keys = {
    authorizer: value('PAYMENT_AUTHORIZER_PRIVATE_KEY'),
    executor: value('SETTLEMENT_SIGNER_PRIVATE_KEY'),
    registrar: value('V2_PROOF_REGISTRAR_PRIVATE_KEY'),
    fundManager: value('V2_PROOF_FUND_MANAGER_PRIVATE_KEY'),
    approver: value('V2_PROOF_APPROVER_PRIVATE_KEY'),
  };
  const keyNames: Record<keyof typeof keys, string> = {
    authorizer: 'PAYMENT_AUTHORIZER_PRIVATE_KEY',
    executor: 'SETTLEMENT_SIGNER_PRIVATE_KEY',
    registrar: 'V2_PROOF_REGISTRAR_PRIVATE_KEY',
    fundManager: 'V2_PROOF_FUND_MANAGER_PRIVATE_KEY',
    approver: 'V2_PROOF_APPROVER_PRIVATE_KEY',
  };
  for (const [role, key] of Object.entries(keys)) {
    if (!KEY_PATTERN.test(key)) {
      throw new Error(
        `${keyNames[role as keyof typeof keys]} must be 0x followed by 64 hex characters (a private key, not an address)`,
      );
    }
  }
  const seen = new Map<string, string>();
  for (const [role, key] of Object.entries(keys)) {
    const name = keyNames[role as keyof typeof keys];
    const other = seen.get(key.toLowerCase());
    if (other) {
      throw new Error(`${other} and ${name} must be different keys`);
    }
    seen.set(key.toLowerCase(), name);
  }

  const rawAmount = value('V2_PROOF_AMOUNT_BASE_UNITS');
  if (rawAmount && !/^[1-9][0-9]*$/.test(rawAmount)) {
    throw new Error(
      'V2_PROOF_AMOUNT_BASE_UNITS must be a positive whole number',
    );
  }
  const amount = rawAmount ? BigInt(rawAmount) : DEFAULT_AMOUNT;
  if (amount > MAX_AMOUNT) {
    throw new Error(
      `V2_PROOF_AMOUNT_BASE_UNITS is capped at ${MAX_AMOUNT} (10 USDC) for a proof run`,
    );
  }

  const rawBlock = value('AEGORA_V2_DEPLOYMENT_BLOCK');
  if (rawBlock && !/^(0|[1-9][0-9]*)$/.test(rawBlock)) {
    throw new Error(
      'AEGORA_V2_DEPLOYMENT_BLOCK must be a non-negative integer',
    );
  }

  const payTo = value('V2_PROOF_PAY_TO');
  if (payTo && !ethers.isAddress(payTo)) {
    throw new Error('V2_PROOF_PAY_TO must be an address');
  }
  const asset = value('V2_PROOF_ASSET') || NETWORKS[chainId].usdc;
  if (!asset || !ethers.isAddress(asset)) {
    throw new Error('Set V2_PROOF_ASSET to the token address for this chain');
  }

  return {
    rpcUrl: value('BLOCKCHAIN_RPC_URL'),
    chainId,
    manifestPath: path.resolve(value('AEGORA_DEPLOYMENT_MANIFEST_PATH')),
    fromBlock: rawBlock ? Number(rawBlock) : 0,
    keys,
    amount,
    payTo: payTo ? ethers.getAddress(payTo) : null,
    asset: ethers.getAddress(asset),
  };
}

function step(n: number, text: string): void {
  console.log(`\n[${n}] ${text}`);
}

function txLine(explorer: string | null, label: string, hash: string | null) {
  if (!hash) {
    console.log(`    ${label}: already on chain`);
    return;
  }
  console.log(`    ${label}: ${explorer ? `${explorer}/tx/${hash}` : hash}`);
}

function formatUsdc(baseUnits: bigint): string {
  return `${ethers.formatUnits(baseUnits, 6)} (${baseUnits} base units)`;
}

async function sendAndWait(
  label: string,
  explorer: string | null,
  send: () => Promise<ethers.ContractTransactionResponse>,
): Promise<void> {
  const tx = await send();
  const receipt = await tx.wait();
  if (!receipt || receipt.status !== 1) {
    throw new Error(`${label} failed on chain: ${tx.hash}`);
  }
  txLine(explorer, label, tx.hash);
}

async function main(): Promise<void> {
  const settings = readSettings(process.env);
  const network = NETWORKS[settings.chainId];
  const { explorer } = network;
  console.log(
    `Protocol V2 proof run on ${network.label} (chain ${settings.chainId})`,
  );

  step(1, 'Connecting and checking roles, balances and the manifest');
  const provider = new JsonRpcProvider(settings.rpcUrl, undefined, {
    cacheTimeout: -1,
  });
  const rpcChainId = Number((await provider.getNetwork()).chainId);
  if (rpcChainId !== settings.chainId) {
    throw new Error(
      `BLOCKCHAIN_RPC_URL is on chain ${rpcChainId}, not CHAIN_ID ${settings.chainId}`,
    );
  }
  const manifest = loadProtocolV2Manifest(settings.manifestPath);

  // The same gateway the API uses: checks the manifest, chain id, contract wiring and that the
  // authorizer and executor keys hold their roles.
  const gatewayConfig: Record<string, string> = {
    BLOCKCHAIN_RPC_URL: settings.rpcUrl,
    CHAIN_ID: String(settings.chainId),
    AEGORA_DEPLOYMENT_MANIFEST_PATH: settings.manifestPath,
    AEGORA_V2_DEPLOYMENT_BLOCK: String(settings.fromBlock),
    PAYMENT_AUTHORIZER_PRIVATE_KEY: settings.keys.authorizer,
    SETTLEMENT_SIGNER_PRIVATE_KEY: settings.keys.executor,
  };
  const gateway = new PaymentV2Gateway({
    get: (key: string) => gatewayConfig[key],
  } as unknown as ConfigService);
  const adapters = await gateway.get();

  const registrar = new Wallet(settings.keys.registrar, provider);
  const fundManager = new Wallet(settings.keys.fundManager, provider);
  const approver = new Wallet(settings.keys.approver);
  const authorizer = new Wallet(settings.keys.authorizer, provider);
  const executor = new Wallet(settings.keys.executor, provider);
  const asset = settings.asset!;
  const payTo = settings.payTo ?? fundManager.address;

  const registryRead = new Contract(
    manifest.contracts.AegoraRegistry,
    REGISTRY_V2_ABI,
    provider,
  );
  const vaultRead = new Contract(
    manifest.contracts.AegoraSpendVault,
    SPEND_VAULT_V2_ABI,
    provider,
  );
  const token = new Contract(asset, TOKEN_ABI, provider);

  const problems: string[] = [];
  if (
    !(await registryRead.hasRole(
      await registryRead.REGISTRAR_ROLE(),
      registrar.address,
    ))
  ) {
    problems.push(
      `V2_PROOF_REGISTRAR_PRIVATE_KEY (${registrar.address}) does not hold REGISTRAR_ROLE on AegoraRegistry`,
    );
  }
  if (
    !(await vaultRead.hasRole(
      await vaultRead.FUND_MANAGER_ROLE(),
      fundManager.address,
    ))
  ) {
    problems.push(
      `V2_PROOF_FUND_MANAGER_PRIVATE_KEY (${fundManager.address}) does not hold FUND_MANAGER_ROLE on AegoraSpendVault`,
    );
  }
  if (!(await registryRead.isAssetAllowed(asset))) {
    problems.push(`Asset ${asset} is not allowlisted on AegoraRegistry`);
  }
  const fundManagerUsdc = BigInt(await token.balanceOf(fundManager.address));
  if (fundManagerUsdc < settings.amount) {
    problems.push(
      `Fund manager ${fundManager.address} holds ${formatUsdc(fundManagerUsdc)} of the token, needs ${formatUsdc(settings.amount)}`,
    );
  }
  for (const [label, wallet] of [
    ['Registrar', registrar],
    ['Fund manager', fundManager],
    ['Authorizer', authorizer],
    ['Executor', executor],
  ] as const) {
    if ((await provider.getBalance(wallet.address)) === 0n) {
      problems.push(`${label} ${wallet.address} has no ETH for gas`);
    }
  }
  if (problems.length > 0) {
    throw new Error(
      `Nothing was sent. Fix these first:\n  - ${problems.join('\n  - ')}`,
    );
  }

  const symbol = String(await token.symbol());
  console.log(`    Token: ${symbol} ${asset}`);
  console.log(`    Amount: ${formatUsdc(settings.amount)}`);
  console.log(`    Approver (signs only): ${approver.address}`);
  console.log(`    Recipient (payTo): ${payTo}`);
  console.log('    All checks passed.');

  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const ids = {
    workspaceId: `proof-ws-${suffix}`,
    agentId: `proof-agent-${suffix}`,
    providerId: `proof-provider-${suffix}`,
    paymentId: `proof-pay-${suffix}`,
  };
  const policyHash = ethers.id(`aegora-v2-proof-policy-${suffix}`);
  const requestFingerprint = ethers.id(`aegora-v2-proof-request-${suffix}`);
  console.log(`    Run id: ${suffix}`);

  const registry = new RegistryV2Adapter(
    new Contract(manifest.contracts.AegoraRegistry, REGISTRY_V2_ABI, registrar),
    new ProtocolV2Writer({
      provider,
      signer: registrar,
      fromBlock: settings.fromBlock,
    }),
  );

  step(2, 'Registering the test agent, provider, policy, limits and approver');
  const chainNow = await adapters.latestBlockTimestamp();
  txLine(
    explorer,
    'registerAgent',
    (
      await registry.registerAgent({
        workspaceId: ids.workspaceId,
        agentId: ids.agentId,
        metadataHash: ethers.id(`agent-${suffix}`),
      })
    ).txHash,
  );
  txLine(
    explorer,
    'registerProvider',
    (
      await registry.registerProvider({
        workspaceId: ids.workspaceId,
        providerId: ids.providerId,
        payTo,
        metadataHash: ethers.id(`provider-${suffix}`),
      })
    ).txHash,
  );
  txLine(
    explorer,
    'anchorPolicy',
    (
      await registry.anchorPolicy({
        agentId: ids.agentId,
        policyHash,
        version: 1n,
        expiresAt: chainNow + POLICY_TTL_SECONDS,
      })
    ).txHash,
  );
  // Autonomous limit 0: every payment needs a workspace approver's signature.
  txLine(
    explorer,
    'setAgentAssetLimits',
    (
      await registry.setAgentAssetLimits({
        agentId: ids.agentId,
        asset,
        hardLimit: settings.amount,
        autonomousLimit: 0n,
      })
    ).txHash,
  );
  txLine(
    explorer,
    'setWorkspaceApprover',
    (
      await registry.setWorkspaceApprover({
        workspaceId: ids.workspaceId,
        approver: approver.address,
        active: true,
      })
    ).txHash,
  );
  txLine(
    explorer,
    'setWorkspaceApprovalThreshold',
    (
      await registry.setWorkspaceApprovalThreshold({
        workspaceId: ids.workspaceId,
        threshold: 1,
      })
    ).txHash,
  );

  step(3, "Funding the agent's vault balance from the fund manager");
  const vaultAddress = manifest.contracts.AegoraSpendVault;
  const agentKey = toAgentBytes32(ids.agentId);
  const tokenAsFundManager = new Contract(asset, TOKEN_ABI, fundManager);
  const vaultAsFundManager = new Contract(
    vaultAddress,
    SPEND_VAULT_V2_ABI,
    fundManager,
  );
  await sendAndWait('approve', explorer, () =>
    tokenAsFundManager.approve(vaultAddress, settings.amount),
  );
  await sendAndWait('deposit', explorer, () =>
    vaultAsFundManager.deposit(agentKey, asset, settings.amount),
  );
  await sendAndWait('setDailyLimit', explorer, () =>
    vaultAsFundManager.setDailyLimit(agentKey, asset, settings.amount),
  );

  const authorizeInput: PaymentManagerAuthorizeInput = {
    paymentId: ids.paymentId,
    agentId: ids.agentId,
    workspaceId: ids.workspaceId,
    providerId: ids.providerId,
    network: `eip155:${settings.chainId}`,
    payTo,
    assetAddress: asset,
    amountBaseUnits: settings.amount.toString(),
    policyHash,
    policyVersion: 1,
    approvalRef: null,
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    requestFingerprint,
    requiresApproval: true,
    approvals: [],
  };

  step(
    4,
    'Checking that the backend refuses to authorize it without an approval (nothing is sent)',
  );
  const rpcManager = new RpcV2PaymentManagerAdapter(gateway);
  const unsigned = await rpcManager
    .authorize(authorizeInput)
    .then(() => null)
    .catch((error: unknown) => error);
  if (!unsigned) {
    throw new Error(
      'An unsigned REVIEW payment was authorized: stop and investigate',
    );
  }
  console.log(
    `    Refused as expected: ${(unsigned as Error).message.split('\n')[0]}`,
  );

  step(5, 'Approver signs the EIP-712 PaymentApproval');
  const signature = await approver.signTypedData(
    paymentApprovalDomain(
      settings.chainId,
      manifest.contracts.AegoraPaymentManager,
    ),
    PAYMENT_APPROVAL_TYPES,
    paymentApprovalMessageFor(toPaymentManagerV2Input(authorizeInput)),
  );
  const signedInput: PaymentManagerAuthorizeInput = {
    ...authorizeInput,
    approvals: [{ approver: approver.address, signature }],
  };
  console.log(`    Signed by ${approver.address}`);

  step(6, 'Authorizing on AegoraPaymentManager (authorizer key)');
  await rpcManager.authorize(signedInput);
  const authorization = await adapters.manager.getAuthorization(ids.paymentId);
  console.log(
    `    Authorized with ${authorization.approverCount} approver signature(s)`,
  );

  step(7, 'Settling through AegoraSpendVault.executePayment (executor key)');
  const before = BigInt(await token.balanceOf(payTo));
  const authorizations = new InMemoryPaymentAuthorizationRepository();
  const record = await authorizations.authorize({
    paymentRequestId: ids.paymentId,
    workspaceId: ids.workspaceId,
    agentId: ids.agentId,
    amountBaseUnits: settings.amount.toString(),
    asset: symbol,
    network: authorizeInput.network,
    providerId: ids.providerId,
    policyVersion: 1,
    policyHash,
    approvalId: null,
    expiresAt: authorizeInput.expiresAt,
  });
  const result = await new VaultV2PaymentAdapter(
    gateway,
    authorizations,
  ).execute({
    authorizationId: record.id,
    paymentRequestId: ids.paymentId,
    workspaceId: ids.workspaceId,
    agentId: ids.agentId,
    amountBaseUnits: settings.amount.toString(),
    asset: symbol,
    network: authorizeInput.network,
    providerId: ids.providerId,
    category: null,
    payTo,
    assetAddress: asset,
    now: new Date(),
  });
  if (result.outcome !== 'SETTLED') {
    throw new Error(
      `Settlement outcome ${result.outcome}: ${result.failureDetail ?? 'no detail'}. ` +
        `The agent ${ids.agentId} still holds the deposit; the fund manager can withdraw it.`,
    );
  }
  const after = BigInt(await token.balanceOf(payTo));
  if (after - before !== settings.amount) {
    throw new Error(
      `Recipient balance moved by ${after - before}, expected ${settings.amount}`,
    );
  }
  txLine(explorer, 'executePayment', result.settlementReference);

  console.log('\nDone: one approved payment settled on chain.');
  console.log(
    `    ${formatUsdc(settings.amount)} ${symbol} moved from the vault to ${payTo}.`,
  );
  if (explorer && result.settlementReference) {
    console.log(`    Open: ${explorer}/tx/${result.settlementReference}`);
  }
}

main().catch((error: unknown) => {
  console.error(
    `\nProof run stopped: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exit(1);
});
