/**
 * Protocol V2 end to end against a local Anvil node. This is the V2 analogue of
 * `chain.integration.spec.ts`: it drives the production adapters (`RpcV2PaymentManagerAdapter`,
 * `VaultV2PaymentAdapter`) against contracts deployed by `aegora-contracts/script/DeployProtocolV2.s.sol`.
 *
 * Skipped unless RUN_CHAIN_V2_INTEGRATION=1. Required environment (values are never logged):
 *   PAYMENT_AUTHORIZER_PRIVATE_KEY    AUTHORIZER_ROLE on AegoraPaymentManager
 *   SETTLEMENT_SIGNER_PRIVATE_KEY     EXECUTOR_ROLE on AegoraSpendVault (must differ from the authorizer)
 *   V2_TEST_REGISTRAR_PRIVATE_KEY     REGISTRAR_ROLE on AegoraRegistry
 *   V2_TEST_FUND_MANAGER_PRIVATE_KEY  FUND_MANAGER_ROLE on AegoraSpendVault
 *   V2_TEST_APPROVER_PRIVATE_KEY      signs REVIEW approvals; made a workspace approver per test
 * Optional: BLOCKCHAIN_RPC_URL (default http://127.0.0.1:8545), CHAIN_ID (default 31337),
 * AEGORA_DEPLOYMENT_MANIFEST_PATH (default ../aegora-contracts/deployments/anvil-31337.json).
 */
// The B7 adapters take PrismaService for DI only; these tests hand them in-memory stand-ins.
jest.mock('../../database/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

import { ConfigService } from '@nestjs/config';
import {
  BaseWallet,
  Contract,
  JsonRpcProvider,
  TypedDataEncoder,
  Wallet,
  concat,
  ethers,
  keccak256,
} from 'ethers';
import path from 'node:path';
import { ErrorCodes } from '../../../app/errors/error-codes';
import { ApplyChainSyncService } from '../../../modules/chain-sync/application/apply-chain-sync.service';
import { RegistryV2SyncApplier } from '../../../modules/chain-sync/application/registry-v2-sync.applier';
import { InMemoryAgentStatusReader } from '../../../modules/chain-sync/infrastructure/in-memory-agent-status.reader';
import { InMemoryChainSyncJobStore } from '../../../modules/chain-sync/infrastructure/in-memory-chain-sync-job.store';
import { InMemoryPolicySnapshotReader } from '../../../modules/chain-sync/infrastructure/in-memory-policy-snapshot.reader';
import { InMemoryProviderSnapshotReader } from '../../../modules/chain-sync/infrastructure/in-memory-provider-snapshot.reader';
import { InlineChainSyncAdapter } from '../../../modules/chain-sync/infrastructure/inline-chain-sync.adapter';
import { RpcRegistryV2Writer } from '../../../modules/chain-sync/infrastructure/rpc-registry-v2.writer';
import { InMemoryPaymentAuthorizationRepository } from '../../../modules/payments/infrastructure/in-memory-payment-authorization.repository';
import { PaymentV2Gateway } from '../../../modules/payments/infrastructure/payment-v2.gateway';
import { RpcV2PaymentManagerAdapter } from '../../../modules/payments/infrastructure/rpc-v2-payment-manager.adapter';
import { VaultV2PaymentAdapter } from '../../../modules/payments/infrastructure/vault-v2-payment.adapter';
import type { PaymentExecuteInput } from '../../../modules/payments/ports/payment.port';
import type { PaymentManagerAuthorizeInput } from '../../../modules/payments/ports/payment-manager.port';
import { ChainConfigError, ChainRevertError } from '../chain.errors';
import {
  loadProtocolV2Manifest,
  type ProtocolV2Manifest,
} from '../v2-manifest';
import {
  AUTH_STATUS,
  type PaymentManagerV2AuthorizeInput,
} from './payment-manager-v2.adapter';
import {
  PAYMENT_APPROVAL_TYPES,
  paymentApprovalDigest,
  paymentApprovalDomain,
  type PaymentApprovalMessage,
} from './payment-approval-typed-data';
import {
  createPaymentV2Adapters,
  type PaymentV2Adapters,
  type PaymentV2ConnectionConfig,
} from './payment-v2.factory';
import {
  PAYMENT_MANAGER_V2_ABI,
  REGISTRY_V2_ABI,
  SPEND_VAULT_V2_ABI,
} from './protocol-v2-abi';
import { ProtocolV2Writer } from './protocol-v2-writer';
import { RegistryV2Adapter } from './registry-v2.adapter';
import { RpcVaultFunder } from '../../../modules/chain-sync/infrastructure/rpc-vault-funder';
import { VaultFunding } from './vault-funding';
import { ApprovalsService } from '../../../modules/approvals/approvals.service';
import { InMemoryApprovalRepository } from '../../../modules/approvals/infrastructure/in-memory-approval.repository';
import { PrismaApprovalSigningAdapter } from '../../../modules/approvals/infrastructure/prisma-approval-signing.adapter';
import { InMemoryWorkspaceAccess } from '../../../modules/identity/in-memory-workspace-access';
import { PrismaApprovalEvidenceReader } from '../../../modules/payments/infrastructure/prisma-approval-evidence.reader';
import { InMemoryWalletRepository } from '../../../modules/wallets/infrastructure/in-memory-wallet.repository';
import type { PrismaService } from '../../database/prisma.service';
import {
  toAgentBytes32,
  toPaymentBytes32,
  toProviderBytes32,
  toWorkspaceBytes32,
} from './v2-ids';

const NETWORK = 'eip155:31337';
/** Symbol the in-memory authorization record uses for the allowlisted mock USDC. */
const ASSET_SYMBOL = 'mUSDC';
const POLICY_TTL_SECONDS = 7200n;
const TEST_TIMEOUT_MS = 180_000;
const TOKEN_ABI = [
  'function symbol() view returns (string)',
  'function balanceOf(address account) view returns (uint256)',
  'function mint(address to, uint256 amount)',
  'function approve(address spender, uint256 amount) returns (bool)',
];

const enabled = process.env.RUN_CHAIN_V2_INTEGRATION === '1';
const testIf = enabled ? it : it.skip;

function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`RUN_CHAIN_V2_INTEGRATION=1 requires ${name}`);
  }
  return value;
}

function connectionValues(): Record<string, string> {
  return {
    BLOCKCHAIN_RPC_URL:
      process.env.BLOCKCHAIN_RPC_URL ?? 'http://127.0.0.1:8545',
    CHAIN_ID: process.env.CHAIN_ID ?? '31337',
    AEGORA_DEPLOYMENT_MANIFEST_PATH: path.resolve(
      process.env.AEGORA_DEPLOYMENT_MANIFEST_PATH ??
        '../aegora-contracts/deployments/anvil-31337.json',
    ),
    PAYMENT_AUTHORIZER_PRIVATE_KEY: requireEnv(
      'PAYMENT_AUTHORIZER_PRIVATE_KEY',
    ),
    SETTLEMENT_SIGNER_PRIVATE_KEY: requireEnv('SETTLEMENT_SIGNER_PRIVATE_KEY'),
  };
}

function configFrom(values: Record<string, string>): ConfigService {
  return { get: (key: string) => values[key] } as unknown as ConfigService;
}

function paymentV2Config(
  overrides: Partial<PaymentV2ConnectionConfig> = {},
): PaymentV2ConnectionConfig {
  const values = connectionValues();
  return {
    rpcUrl: values.BLOCKCHAIN_RPC_URL,
    expectedChainId: Number(values.CHAIN_ID),
    manifestPath: values.AEGORA_DEPLOYMENT_MANIFEST_PATH,
    authorizerPrivateKey: values.PAYMENT_AUTHORIZER_PRIVATE_KEY,
    executorPrivateKey: values.SETTLEMENT_SIGNER_PRIVATE_KEY,
    fromBlock: 0,
    ...overrides,
  };
}

/**
 * Signs an API signing payload the way a browser wallet does (eth_signTypedData_v4): the domain
 * is hashed with the payload's own `types.EIP712Domain`, so a missing or wrong entry fails here.
 */
async function signLikeWallet(
  wallet: BaseWallet,
  payload: {
    domain: Record<string, unknown>;
    types: Record<string, Array<{ name: string; type: string }>>;
    message: Record<string, unknown>;
  },
): Promise<string> {
  const { EIP712Domain: domainType, ...messageTypes } = payload.types;
  if (!domainType) throw new Error('signing payload has no EIP712Domain type');
  const digest = keccak256(
    concat([
      '0x1901',
      TypedDataEncoder.hashStruct(
        'EIP712Domain',
        { EIP712Domain: domainType },
        payload.domain,
      ),
      TypedDataEncoder.from(messageTypes).hash(payload.message),
    ]),
  );
  return wallet.signingKey.sign(digest).serialized;
}

describe('Protocol V2 wiring against Anvil', () => {
  testIf(
    'wires the authorizer and executor roles from the deployed manifest',
    async () => {
      const adapters = await createPaymentV2Adapters(paymentV2Config());
      expect(await adapters.latestBlockTimestamp()).toBeGreaterThan(0n);
    },
    TEST_TIMEOUT_MS,
  );

  testIf(
    'refuses one key for both the authorizer and the executor',
    async () => {
      const { authorizerPrivateKey } = paymentV2Config();
      const error = await createPaymentV2Adapters(
        paymentV2Config({ executorPrivateKey: authorizerPrivateKey }),
      ).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(ChainConfigError);
      expect((error as Error).message).toMatch(/must be different keys/);
    },
    TEST_TIMEOUT_MS,
  );

  testIf(
    'refuses a manifest for another chain id',
    async () => {
      const error = await createPaymentV2Adapters(
        paymentV2Config({ expectedChainId: 31338 }),
      ).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(ChainConfigError);
      expect((error as Error).message).toMatch(
        /Manifest chainId does not match CHAIN_ID/,
      );
    },
    TEST_TIMEOUT_MS,
  );
});

type Harness = {
  chainId: number;
  provider: JsonRpcProvider;
  manifest: ProtocolV2Manifest;
  /** Mock USDC address, found from the registry allowlist on chain. */
  asset: string;
  adapters: PaymentV2Adapters;
  rpcManager: RpcV2PaymentManagerAdapter;
  vaultPayment: VaultV2PaymentAdapter;
  authorizations: InMemoryPaymentAuthorizationRepository;
  registry: RegistryV2Adapter;
  authorizer: Wallet;
  registrar: Wallet;
  fundManager: Wallet;
  approver: Wallet;
  depositor: Wallet;
};

let opened: Harness | undefined;

function harness(): Harness {
  if (!opened) {
    throw new Error('Protocol V2 integration harness was not opened');
  }
  return opened;
}

async function openHarness(): Promise<Harness> {
  const values = connectionValues();
  const chainId = Number(values.CHAIN_ID);
  const provider = new JsonRpcProvider(values.BLOCKCHAIN_RPC_URL, undefined, {
    cacheTimeout: -1,
  });
  const manifest = loadProtocolV2Manifest(
    values.AEGORA_DEPLOYMENT_MANIFEST_PATH,
  );

  // The production gateway connects with the same env it reads in the app, so this exercises
  // the real startup path: manifest checks, chain id check, and the wiring check on chain.
  const gateway = new PaymentV2Gateway(configFrom(values));
  const adapters = await gateway.get();

  const authorizer = new Wallet(
    values.PAYMENT_AUTHORIZER_PRIVATE_KEY,
    provider,
  );
  const registrar = new Wallet(
    requireEnv('V2_TEST_REGISTRAR_PRIVATE_KEY'),
    provider,
  );
  const fundManager = new Wallet(
    requireEnv('V2_TEST_FUND_MANAGER_PRIVATE_KEY'),
    provider,
  );
  const approver = new Wallet(
    requireEnv('V2_TEST_APPROVER_PRIVATE_KEY'),
    provider,
  );
  const depositor = new Wallet(Wallet.createRandom().privateKey, provider);

  const registryRoles = new Contract(
    manifest.contracts.AegoraRegistry,
    REGISTRY_V2_ABI,
    provider,
  );
  if (
    !(await registryRoles.hasRole(
      await registryRoles.REGISTRAR_ROLE(),
      registrar.address,
    ))
  ) {
    throw new Error(
      'V2_TEST_REGISTRAR_PRIVATE_KEY does not hold REGISTRAR_ROLE on AegoraRegistry',
    );
  }
  const vaultRoles = new Contract(
    manifest.contracts.AegoraSpendVault,
    SPEND_VAULT_V2_ABI,
    provider,
  );
  if (
    !(await vaultRoles.hasRole(
      await vaultRoles.FUND_MANAGER_ROLE(),
      fundManager.address,
    ))
  ) {
    throw new Error(
      'V2_TEST_FUND_MANAGER_PRIVATE_KEY does not hold FUND_MANAGER_ROLE on AegoraSpendVault',
    );
  }

  await (
    await registrar.sendTransaction({
      to: depositor.address,
      value: ethers.parseEther('1'),
    })
  ).wait();

  const authorizations = new InMemoryPaymentAuthorizationRepository();
  return {
    chainId,
    provider,
    manifest,
    asset: await findAllowedMockUsdc(provider, manifest),
    adapters,
    rpcManager: new RpcV2PaymentManagerAdapter(gateway),
    vaultPayment: new VaultV2PaymentAdapter(gateway, authorizations),
    authorizations,
    registry: new RegistryV2Adapter(
      new Contract(
        manifest.contracts.AegoraRegistry,
        REGISTRY_V2_ABI,
        registrar,
      ),
      new ProtocolV2Writer({ provider, signer: registrar, fromBlock: 0 }),
    ),
    authorizer,
    registrar,
    fundManager,
    approver,
    depositor,
  };
}

/**
 * The deploy script allowlists two mock tokens and does not write their addresses to the manifest.
 * Read the allowlist events and pick the allowed token whose on-chain symbol is mUSDC.
 */
async function findAllowedMockUsdc(
  provider: JsonRpcProvider,
  manifest: ProtocolV2Manifest,
): Promise<string> {
  const registry = new Contract(
    manifest.contracts.AegoraRegistry,
    REGISTRY_V2_ABI,
    provider,
  );
  const events = await registry.queryFilter(
    'AssetAllowlistUpdated',
    0,
    'latest',
  );
  for (const event of events) {
    if (!('args' in event)) continue;
    const asset = ethers.getAddress(String(event.args.asset));
    if (!(await registry.isAssetAllowed(asset))) continue;
    const symbol = await new Contract(asset, TOKEN_ABI, provider).symbol();
    if (symbol === ASSET_SYMBOL) {
      return asset;
    }
  }
  throw new Error(
    'No allowed mUSDC on this deployment: run DeployProtocolV2 against the local node first',
  );
}

type Fixture = {
  suffix: string;
  workspaceId: string;
  agentId: string;
  providerId: string;
  paymentId: string;
  payTo: string;
  policyHash: string;
  requestFingerprint: string;
};

function newFixture(): Fixture {
  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  return {
    suffix,
    workspaceId: `ws-${suffix}`,
    agentId: `agt-${suffix}`,
    providerId: `prov-${suffix}`,
    paymentId: `pay-${suffix}`,
    payTo: Wallet.createRandom().address,
    policyHash: ethers.id(`policy-${suffix}`),
    requestFingerprint: ethers.id(`fingerprint-${suffix}`),
  };
}

/** Registers the agent, provider, policy and asset limit that a payment needs on chain. */
async function registerFixture(
  h: Harness,
  f: Fixture,
  limits = { hardLimit: 5000n, autonomousLimit: 1000n },
): Promise<void> {
  const now = await h.adapters.latestBlockTimestamp();
  await h.registry.registerAgent({
    workspaceId: f.workspaceId,
    agentId: f.agentId,
    metadataHash: ethers.id(`agent-${f.suffix}`),
  });
  await h.registry.registerProvider({
    workspaceId: f.workspaceId,
    providerId: f.providerId,
    payTo: f.payTo,
    metadataHash: ethers.id(`provider-${f.suffix}`),
  });
  await h.registry.anchorPolicy({
    agentId: f.agentId,
    policyHash: f.policyHash,
    version: 1n,
    expiresAt: now + POLICY_TTL_SECONDS,
  });
  await h.registry.setAgentAssetLimits({
    agentId: f.agentId,
    asset: h.asset,
    hardLimit: limits.hardLimit,
    autonomousLimit: limits.autonomousLimit,
  });
}

/** Makes the approver a workspace approver with a threshold of one. */
async function enableApprover(h: Harness, f: Fixture): Promise<void> {
  await h.registry.setWorkspaceApprover({
    workspaceId: f.workspaceId,
    approver: h.approver.address,
    active: true,
  });
  await h.registry.setWorkspaceApprovalThreshold({
    workspaceId: f.workspaceId,
    threshold: 1,
  });
}

/** Deposits through the vault as an ordinary depositor, then sets the fund manager's daily limit. */
async function fundAgent(
  h: Harness,
  f: Fixture,
  amount: bigint,
): Promise<void> {
  const vaultAddress = h.manifest.contracts.AegoraSpendVault;
  const token = new Contract(h.asset, TOKEN_ABI, h.depositor);
  await (await token.mint(h.depositor.address, amount)).wait();
  await (await token.approve(vaultAddress, amount)).wait();
  const vault = new Contract(vaultAddress, SPEND_VAULT_V2_ABI, h.depositor);
  await (
    await vault.deposit(toAgentBytes32(f.agentId), h.asset, amount)
  ).wait();
  const fundVault = new Contract(
    vaultAddress,
    SPEND_VAULT_V2_ABI,
    h.fundManager,
  );
  await (
    await fundVault.setDailyLimit(toAgentBytes32(f.agentId), h.asset, amount)
  ).wait();
}

function authorizeInput(
  h: Harness,
  f: Fixture,
  amount: bigint,
  options: { requiresApproval?: boolean; expiresAt?: Date } = {},
): PaymentManagerAuthorizeInput {
  return {
    paymentId: f.paymentId,
    agentId: f.agentId,
    workspaceId: f.workspaceId,
    providerId: f.providerId,
    network: NETWORK,
    payTo: f.payTo,
    assetAddress: h.asset,
    amountBaseUnits: amount.toString(),
    policyHash: f.policyHash,
    policyVersion: 1,
    approvalRef: null,
    expiresAt: options.expiresAt ?? new Date(Date.now() + 3600 * 1000),
    requestFingerprint: f.requestFingerprint,
    requiresApproval: options.requiresApproval ?? false,
    approvals: [],
  };
}

/** The business-level input the raw `PaymentManagerV2Adapter` takes, from the port input. */
function toV2Input(
  input: PaymentManagerAuthorizeInput,
): PaymentManagerV2AuthorizeInput {
  return {
    paymentId: input.paymentId,
    workspaceId: input.workspaceId!,
    agentId: input.agentId,
    providerId: input.providerId,
    payTo: input.payTo,
    asset: input.assetAddress,
    amountBaseUnits: BigInt(input.amountBaseUnits),
    policyHash: input.policyHash,
    policyVersion: BigInt(input.policyVersion),
    requestFingerprint: input.requestFingerprint!,
    approvalRef: ethers.ZeroHash,
    expiresAt: BigInt(Math.floor(input.expiresAt.getTime() / 1000)),
    requiresApproval: input.requiresApproval ?? true,
    approvals: input.approvals ?? [],
  };
}

/**
 * The message approvers sign, built independently of the adapter's struct. The chain is the
 * judge: a mapping mistake here shows up as a rejected signature or a digest mismatch.
 */
function approvalMessage(
  input: PaymentManagerV2AuthorizeInput,
): PaymentApprovalMessage {
  return {
    paymentId: toPaymentBytes32(input.paymentId),
    workspaceId: toWorkspaceBytes32(input.workspaceId),
    agentId: toAgentBytes32(input.agentId),
    providerId: toProviderBytes32(input.providerId),
    payTo: ethers.getAddress(input.payTo),
    asset: ethers.getAddress(input.asset),
    amountBaseUnits: input.amountBaseUnits,
    policyHash: input.policyHash.toLowerCase(),
    policyVersion: input.policyVersion,
    requestFingerprint: input.requestFingerprint.toLowerCase(),
    hook: ethers.ZeroAddress,
    hookDataHash: ethers.ZeroHash,
    expiresAt: input.expiresAt,
  };
}

/** The `AuthorizationParams` struct that `hashPaymentApproval` takes on chain. */
function onChainAuthorization(input: PaymentManagerV2AuthorizeInput) {
  return {
    ...approvalMessage(input),
    approvalRef: input.approvalRef,
    requiresApproval: input.requiresApproval,
  };
}

async function withApproval(
  h: Harness,
  input: PaymentManagerAuthorizeInput,
  signer: BaseWallet,
): Promise<PaymentManagerAuthorizeInput> {
  const signature = await signer.signTypedData(
    paymentApprovalDomain(h.chainId, h.manifest.contracts.AegoraPaymentManager),
    PAYMENT_APPROVAL_TYPES,
    approvalMessage(toV2Input(input)),
  );
  return {
    ...input,
    approvals: [{ approver: signer.address, signature }],
  };
}

/** The off-chain record the vault adapter checks before paying (the application's own authorization). */
async function recordAuthorization(
  h: Harness,
  input: PaymentManagerAuthorizeInput,
): Promise<string> {
  const record = await h.authorizations.authorize({
    paymentRequestId: input.paymentId,
    workspaceId: input.workspaceId!,
    agentId: input.agentId,
    amountBaseUnits: input.amountBaseUnits,
    asset: ASSET_SYMBOL,
    network: input.network,
    providerId: input.providerId,
    policyVersion: input.policyVersion,
    policyHash: input.policyHash,
    approvalId: null,
    expiresAt: new Date(Date.now() + 3600 * 1000),
  });
  return record.id;
}

function executeInput(
  h: Harness,
  f: Fixture,
  authorizationId: string,
  amount: bigint,
  payTo = f.payTo,
): PaymentExecuteInput {
  return {
    authorizationId,
    paymentRequestId: f.paymentId,
    workspaceId: f.workspaceId,
    agentId: f.agentId,
    amountBaseUnits: amount.toString(),
    asset: ASSET_SYMBOL,
    network: NETWORK,
    providerId: f.providerId,
    category: null,
    payTo,
    assetAddress: h.asset,
    now: new Date(),
  };
}

function outcomeQuery(f: Fixture, amount: bigint) {
  return {
    paymentRequestId: f.paymentId,
    agentId: f.agentId,
    amountBaseUnits: amount.toString(),
  };
}

async function tokenBalance(h: Harness, account: string): Promise<bigint> {
  return new Contract(h.asset, TOKEN_ABI, h.provider).balanceOf(account);
}

describe('Protocol V2 payments against Anvil', () => {
  beforeAll(async () => {
    if (enabled) {
      opened = await openHarness();
    }
  }, TEST_TIMEOUT_MS);

  afterAll(() => {
    opened?.provider.destroy();
  });

  testIf(
    'pays an ALLOW payment once and replays the original transfer',
    async () => {
      const h = harness();
      const f = newFixture();
      await registerFixture(h, f);
      await fundAgent(h, f, 5000n);

      const input = authorizeInput(h, f, 500n);
      await h.rpcManager.authorize(input);
      const replay = await h.adapters.manager.authorize(toV2Input(input));
      expect(replay).toMatchObject({ alreadyDone: true });
      expect(replay.txHash).toMatch(/^0x[0-9a-f]{64}$/);

      const authorizationId = await recordAuthorization(h, input);
      const paid = await h.vaultPayment.execute(
        executeInput(h, f, authorizationId, 500n),
      );
      expect(paid).toMatchObject({
        outcome: 'SETTLED',
        settlementReference: expect.stringMatching(/^0x[0-9a-f]{64}$/),
        failureDetail: null,
      });

      // A retry must not send a second transfer: it returns the original one.
      expect(
        await h.vaultPayment.execute(executeInput(h, f, authorizationId, 500n)),
      ).toEqual(paid);
      expect(await h.vaultPayment.findOutcome(outcomeQuery(f, 500n))).toEqual(
        paid,
      );
      expect(
        await h.adapters.vault.balanceOf({
          agentId: f.agentId,
          asset: h.asset,
        }),
      ).toBe(4500n);
      expect(await tokenBalance(h, f.payTo)).toBe(500n);
      expect(
        (await h.adapters.manager.getAuthorization(f.paymentId)).status,
      ).toBe(AUTH_STATUS.CONSUMED);
    },
    TEST_TIMEOUT_MS,
  );

  testIf(
    'refuses an amount above the autonomous limit when no approval is attached',
    async () => {
      const h = harness();
      const f = newFixture();
      await registerFixture(h, f);
      await enableApprover(h, f);

      // Above the autonomous limit the contract requires approvals even though the caller said ALLOW.
      const error = await h.adapters.manager
        .authorize(toV2Input(authorizeInput(h, f, 2000n)))
        .catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(ChainRevertError);
      expect((error as ChainRevertError).reason).toMatch(/ApprovalsRequired/);
      expect(
        (await h.adapters.manager.getAuthorization(f.paymentId)).status,
      ).toBe(AUTH_STATUS.NONE);
    },
    TEST_TIMEOUT_MS,
  );

  testIf(
    'refuses a REVIEW payment without approver signatures before sending a transaction',
    async () => {
      const h = harness();
      const f = newFixture();
      await registerFixture(h, f);
      await enableApprover(h, f);

      const nonceBefore = await h.provider.getTransactionCount(
        h.authorizer.address,
        'latest',
      );
      const error = await h.adapters.manager
        .authorize(
          toV2Input(authorizeInput(h, f, 2000n, { requiresApproval: true })),
        )
        .catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(ChainRevertError);
      expect((error as ChainRevertError).reason).toMatch(/ApprovalsRequired/);
      expect(
        await h.provider.getTransactionCount(h.authorizer.address, 'latest'),
      ).toBe(nonceBefore);
    },
    TEST_TIMEOUT_MS,
  );

  testIf(
    'the off-chain approval digest equals hashPaymentApproval on chain',
    async () => {
      const h = harness();
      const f = newFixture();
      const input = toV2Input(
        authorizeInput(h, f, 2000n, { requiresApproval: true }),
      );
      const manager = new Contract(
        h.manifest.contracts.AegoraPaymentManager,
        PAYMENT_MANAGER_V2_ABI,
        h.provider,
      );
      const local = paymentApprovalDigest(
        paymentApprovalDomain(
          h.chainId,
          h.manifest.contracts.AegoraPaymentManager,
        ),
        approvalMessage(input),
      );
      expect(
        await manager.hashPaymentApproval(onChainAuthorization(input)),
      ).toBe(local);
    },
    TEST_TIMEOUT_MS,
  );

  testIf(
    'pays a REVIEW payment that a workspace approver signed, exactly once',
    async () => {
      const h = harness();
      const f = newFixture();
      await registerFixture(h, f);
      await enableApprover(h, f);
      await fundAgent(h, f, 5000n);

      const input = await withApproval(
        h,
        authorizeInput(h, f, 2000n, { requiresApproval: true }),
        h.approver,
      );
      await h.rpcManager.authorize(input);
      expect(
        await h.adapters.manager.authorize(toV2Input(input)),
      ).toMatchObject({ alreadyDone: true });
      expect(
        (await h.adapters.manager.getAuthorization(f.paymentId)).approverCount,
      ).toBe(1);

      // The same paymentId with a different amount is a different authorization and must fail.
      const conflict = await h.adapters.manager
        .authorize(toV2Input({ ...input, amountBaseUnits: '1500' }))
        .catch((caught: unknown) => caught);
      expect((conflict as ChainRevertError).reason).toMatch(
        /PaymentIdAlreadyUsed/,
      );

      const authorizationId = await recordAuthorization(h, input);
      const paid = await h.vaultPayment.execute(
        executeInput(h, f, authorizationId, 2000n),
      );
      expect(paid).toMatchObject({ outcome: 'SETTLED' });
      expect(
        await h.vaultPayment.execute(
          executeInput(h, f, authorizationId, 2000n),
        ),
      ).toEqual(paid);
      expect(await tokenBalance(h, f.payTo)).toBe(2000n);
    },
    TEST_TIMEOUT_MS,
  );

  testIf(
    'refuses an approval from an address that is not a workspace approver',
    async () => {
      const h = harness();
      const f = newFixture();
      await registerFixture(h, f);
      await enableApprover(h, f);

      const stranger = Wallet.createRandom();
      const input = await withApproval(
        h,
        authorizeInput(h, f, 2000n, { requiresApproval: true }),
        stranger,
      );
      const error = await h.adapters.manager
        .authorize(toV2Input(input))
        .catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(ChainRevertError);
      expect((error as ChainRevertError).reason).toMatch(
        /NotWorkspaceApprover/,
      );
      expect(
        (await h.adapters.manager.getAuthorization(f.paymentId)).status,
      ).toBe(AUTH_STATUS.NONE);
    },
    TEST_TIMEOUT_MS,
  );

  testIf(
    'does not pay a recipient other than the authorized one',
    async () => {
      const h = harness();
      const f = newFixture();
      await registerFixture(h, f);
      await fundAgent(h, f, 5000n);

      const input = authorizeInput(h, f, 500n);
      await h.rpcManager.authorize(input);
      const authorizationId = await recordAuthorization(h, input);
      const attacker = Wallet.createRandom().address;

      const result = await h.vaultPayment.execute(
        executeInput(h, f, authorizationId, 500n, attacker),
      );
      expect(result).toMatchObject({ outcome: 'FAILED' });
      expect(result.failureDetail).toMatch(/SpendVault rejected the payment/);
      expect(await tokenBalance(h, attacker)).toBe(0n);
      expect(
        await h.adapters.vault.balanceOf({
          agentId: f.agentId,
          asset: h.asset,
        }),
      ).toBe(5000n);
      expect(
        (await h.adapters.manager.getAuthorization(f.paymentId)).status,
      ).toBe(AUTH_STATUS.AUTHORIZED);
    },
    TEST_TIMEOUT_MS,
  );

  testIf(
    'refuses authorization for a revoked agent with a readable error',
    async () => {
      const h = harness();
      const f = newFixture();
      await registerFixture(h, f);
      await h.registry.setAgentStatus({
        agentId: f.agentId,
        status: 'REVOKED',
      });

      const error = await h.rpcManager
        .authorize(authorizeInput(h, f, 500n))
        .catch((caught: unknown) => caught);
      expect(error).toMatchObject({
        code: ErrorCodes.PAYMENT_MANAGER_DENIED,
        httpStatus: 409,
      });
      expect((error as Error).message).toMatch(/AgentNotActive/);
      expect(
        (await h.adapters.manager.getAuthorization(f.paymentId)).status,
      ).toBe(AUTH_STATUS.NONE);
    },
    TEST_TIMEOUT_MS,
  );

  testIf(
    'a revoked authorization cannot be paid and reconciles as FAILED',
    async () => {
      const h = harness();
      const f = newFixture();
      await registerFixture(h, f);
      await fundAgent(h, f, 5000n);

      const input = authorizeInput(h, f, 500n);
      await h.rpcManager.authorize(input);
      const authorizationId = await recordAuthorization(h, input);

      const manager = new Contract(
        h.manifest.contracts.AegoraPaymentManager,
        PAYMENT_MANAGER_V2_ABI,
        h.authorizer,
      );
      await (await manager.revoke(toPaymentBytes32(f.paymentId))).wait();
      expect(
        (await h.adapters.manager.getAuthorization(f.paymentId)).status,
      ).toBe(AUTH_STATUS.REVOKED);

      const paid = await h.vaultPayment.execute(
        executeInput(h, f, authorizationId, 500n),
      );
      expect(paid).toMatchObject({ outcome: 'FAILED' });
      expect(
        await h.vaultPayment.findOutcome(outcomeQuery(f, 500n)),
      ).toMatchObject({
        outcome: 'FAILED',
        failureDetail: expect.stringMatching(/revoked/),
      });
      expect(await tokenBalance(h, f.payTo)).toBe(0n);
    },
    TEST_TIMEOUT_MS,
  );

  // Runs last: it advances the chain clock, which later tests do not rely on.
  testIf(
    'an authorization that expires on chain without payment reconciles as FAILED',
    async () => {
      const h = harness();
      const f = newFixture();
      await registerFixture(h, f);
      await fundAgent(h, f, 5000n);

      const chainNow = await h.adapters.latestBlockTimestamp();
      const input = authorizeInput(h, f, 500n, {
        expiresAt: new Date(Number(chainNow + 60n) * 1000),
      });
      await h.rpcManager.authorize(input);
      const authorizationId = await recordAuthorization(h, input);

      await expect(
        h.vaultPayment.findOutcome(outcomeQuery(f, 500n)),
      ).resolves.toMatchObject({ outcome: 'UNKNOWN' });

      await h.provider.send('evm_increaseTime', [120]);
      await h.provider.send('evm_mine', []);

      await expect(
        h.vaultPayment.findOutcome(outcomeQuery(f, 500n)),
      ).resolves.toMatchObject({
        outcome: 'FAILED',
        failureDetail: expect.stringMatching(/expired on chain/),
      });
      await expect(
        h.vaultPayment.execute(executeInput(h, f, authorizationId, 500n)),
      ).resolves.toMatchObject({ outcome: 'FAILED' });
      expect(await tokenBalance(h, f.payTo)).toBe(0n);
    },
    TEST_TIMEOUT_MS,
  );
});

/**
 * Chain-sync (ADR-0017) with the production writer: Postgres-shaped snapshots go
 * through RegistryV2SyncApplier and RpcRegistryV2Writer, and the PaymentManager
 * then accepts or refuses payments based only on what the sync wrote.
 */
describe('Chain-sync to the V2 Registry against Anvil', () => {
  // Its own harness: the payments block above destroys its provider in afterAll.
  beforeAll(async () => {
    if (enabled) {
      opened = await openHarness();
    }
  }, TEST_TIMEOUT_MS);

  afterAll(() => {
    opened?.provider.destroy();
  });

  function syncFor(h: Harness) {
    const values = connectionValues();
    const config = configFrom({
      ...values,
      PAYMENT_MANAGER_MODE: 'rpc-v2',
      REGISTRAR_PRIVATE_KEY: requireEnv('V2_TEST_REGISTRAR_PRIVATE_KEY'),
    });
    const store = new InMemoryChainSyncJobStore();
    const agents = new InMemoryAgentStatusReader();
    const policies = new InMemoryPolicySnapshotReader();
    const providers = new InMemoryProviderSnapshotReader();
    const writer = new RpcRegistryV2Writer(config);
    const v2 = new RegistryV2SyncApplier(
      writer,
      {
        network: () => NETWORK,
        assets: () => [{ symbol: ASSET_SYMBOL, address: h.asset }],
      },
      agents,
      policies,
      providers,
      { enabled: false, topUp: () => Promise.resolve({ txHash: null }) },
    );
    const applier = new ApplyChainSyncService(
      store,
      // V1 port: never reached in rpc-v2 mode.
      {} as never,
      agents,
      policies,
      providers,
      config,
      v2,
    );
    return {
      writer,
      store,
      agents,
      policies,
      providers,
      sync: new InlineChainSyncAdapter(store, applier),
    };
  }

  testIf(
    'verifies the registrar role at startup and refuses a key without it',
    async () => {
      const h = harness();
      await expect(syncFor(h).writer.onApplicationBootstrap()).resolves.toBe(
        undefined,
      );

      const withoutRole = new RpcRegistryV2Writer(
        configFrom({
          ...connectionValues(),
          PAYMENT_MANAGER_MODE: 'rpc-v2',
          REGISTRAR_PRIVATE_KEY: Wallet.createRandom().privateKey,
        }),
      );
      await expect(withoutRole.onApplicationBootstrap()).rejects.toThrow(
        /does not hold REGISTRAR_ROLE/,
      );
    },
    TEST_TIMEOUT_MS,
  );

  testIf(
    'an agent set up only through sync settles an ALLOW payment, and its pause reaches the chain',
    async () => {
      const h = harness();
      const f = newFixture();
      const s = syncFor(h);
      const serviceId = `svc-${f.suffix}`;

      s.agents.set(f.agentId, 'ACTIVE');
      s.policies.set({
        id: `pol-${f.suffix}`,
        agentId: f.agentId,
        workspaceId: f.workspaceId,
        version: 1,
        policyHash: f.policyHash,
        perTransactionMaxBaseUnits: '5000',
        approvalThresholdBaseUnits: '1000',
        dailyBudgetBaseUnits: '10000000',
        allowedAssets: [ASSET_SYMBOL],
        allowedNetworks: [NETWORK],
        expiresAt: new Date(Date.now() + 3600 * 1000),
      });
      s.providers.set({
        serviceId,
        workspaceId: f.workspaceId,
        providerKey: f.providerId,
        payTo: f.payTo,
        serviceStatus: 'ACTIVE',
        providerStatus: 'ACTIVE',
        providerVerified: true,
      });

      const jobs = [
        await s.sync.enqueueRegisterAgent({
          workspaceId: f.workspaceId,
          agentId: f.agentId,
        }),
        await s.sync.enqueuePublishPolicy({
          workspaceId: f.workspaceId,
          agentId: f.agentId,
          policyId: `pol-${f.suffix}`,
        }),
        await s.sync.enqueueRegisterProvider({
          workspaceId: f.workspaceId,
          providerKey: f.providerId,
          serviceId,
        }),
      ];
      expect(jobs.map((job) => job.status)).toEqual([
        'SUCCEEDED',
        'SUCCEEDED',
        'SUCCEEDED',
      ]);
      expect(
        await h.registry.getAgentAssetLimit({
          agentId: f.agentId,
          asset: h.asset,
        }),
      ).toEqual({
        hardLimitBaseUnits: 5000n,
        autonomousLimitBaseUnits: 1000n,
        configured: true,
      });

      // Settles with nothing registered by hand.
      await fundAgent(h, f, 5000n);
      const input = authorizeInput(h, f, 500n);
      await h.rpcManager.authorize(input);
      const paid = await h.vaultPayment.execute(
        executeInput(h, f, await recordAuthorization(h, input), 500n),
      );
      expect(paid.outcome).toBe('SETTLED');
      expect(await tokenBalance(h, f.payTo)).toBe(500n);

      // Above the synced autonomous limit, the chain demands approvals.
      const above = await h.rpcManager
        .authorize({
          ...authorizeInput(h, f, 1500n),
          paymentId: `${f.paymentId}-above`,
        })
        .catch((caught: unknown) => caught);
      expect((above as Error).message).toMatch(/Approval/);

      // A pause synced to the chain refuses the next payment.
      s.agents.set(f.agentId, 'PAUSED');
      const paused = await s.sync.enqueueSetAgentStatus({
        workspaceId: f.workspaceId,
        agentId: f.agentId,
        status: 'PAUSED',
      });
      expect(paused.status).toBe('SUCCEEDED');
      const error = await h.rpcManager
        .authorize({
          ...authorizeInput(h, f, 500n),
          paymentId: `${f.paymentId}-2`,
        })
        .catch((caught: unknown) => caught);
      expect((error as Error).message).toMatch(/AgentNotActive/);
    },
    TEST_TIMEOUT_MS,
  );
});

describe('Vault funding tool (chain:v2-fund-agent) against Anvil', () => {
  // Its own harness: earlier blocks destroy theirs in afterAll.
  let h: Harness;

  beforeAll(async () => {
    if (enabled) {
      h = await openHarness();
    }
  }, TEST_TIMEOUT_MS);

  afterAll(() => {
    if (enabled) h.provider.destroy();
  });

  async function mintToFundManager(amount: bigint): Promise<void> {
    const token = new Contract(h.asset, TOKEN_ABI, h.depositor);
    await (await token.mint(h.fundManager.address, amount)).wait();
  }

  testIf(
    'funds a registered agent so its ALLOW payment settles, and a rerun only deposits',
    async () => {
      const f = newFixture();
      await registerFixture(h, f);
      await mintToFundManager(10_000n);
      const funding = new VaultFunding(h.provider, h.fundManager, h.manifest);
      const request = {
        agentId: f.agentId,
        asset: h.asset,
        deposit: 4000n,
        dailyLimit: 3000n,
      };

      const before = await funding.inspect(f.agentId, h.asset);
      expect(before).toMatchObject({
        agentStatus: 'ACTIVE',
        hasFundManagerRole: true,
        assetAllowed: true,
        agentBalance: 0n,
        dailyLimit: 0n,
      });
      expect(VaultFunding.problems(request, before)).toEqual([]);
      const steps = VaultFunding.steps(request, before);
      expect(steps).toEqual(['approve', 'deposit', 'setDailyLimit']);
      const sent = await funding.execute(request, steps);
      expect(sent.deposit).toMatch(/^0x[0-9a-f]{64}$/);

      const after = await funding.inspect(f.agentId, h.asset);
      expect(after).toMatchObject({ agentBalance: 4000n, dailyLimit: 3000n });

      const input = authorizeInput(h, f, 500n);
      await h.rpcManager.authorize(input);
      const authorizationId = await recordAuthorization(h, input);
      expect(
        await h.vaultPayment.execute(executeInput(h, f, authorizationId, 500n)),
      ).toMatchObject({ outcome: 'SETTLED' });
      expect(await tokenBalance(h, f.payTo)).toBe(500n);

      const rerun = await funding.inspect(f.agentId, h.asset);
      expect(rerun).toMatchObject({ agentBalance: 3500n, spentToday: 500n });
      expect(VaultFunding.steps(request, rerun)).toEqual([
        'approve',
        'deposit',
      ]);
    },
    TEST_TIMEOUT_MS,
  );

  testIf(
    'automatic funding (RpcVaultFunder) tops up to the cap, sets the daily budget, and refills after a payment',
    async () => {
      const f = newFixture();
      await registerFixture(h, f);
      await mintToFundManager(10_000n);
      const funder = new RpcVaultFunder(
        configFrom({
          ...connectionValues(),
          PAYMENT_MANAGER_MODE: 'rpc-v2',
          FUND_MANAGER_PRIVATE_KEY: requireEnv(
            'V2_TEST_FUND_MANAGER_PRIVATE_KEY',
          ),
          AEGORA_V2_AUTO_FUND_MAX_BASE_UNITS: '3000',
        }),
      );
      expect(funder.enabled).toBe(true);
      const funding = new VaultFunding(h.provider, h.fundManager, h.manifest);
      const topUp = () =>
        funder.topUp({
          agentId: f.agentId,
          asset: h.asset,
          dailyBudgetBaseUnits: 5000n,
        });

      expect((await topUp()).txHash).toMatch(/^0x[0-9a-f]{64}$/);
      expect(await funding.inspect(f.agentId, h.asset)).toMatchObject({
        agentBalance: 3000n,
        dailyLimit: 5000n,
      });
      // Already funded: nothing is sent.
      expect(await topUp()).toEqual({ txHash: null });

      const input = authorizeInput(h, f, 500n);
      await h.rpcManager.authorize(input);
      const authorizationId = await recordAuthorization(h, input);
      expect(
        await h.vaultPayment.execute(executeInput(h, f, authorizationId, 500n)),
      ).toMatchObject({ outcome: 'SETTLED' });

      await topUp();
      expect(await funding.inspect(f.agentId, h.asset)).toMatchObject({
        agentBalance: 3000n,
        dailyLimit: 5000n,
        spentToday: 500n,
      });
    },
    TEST_TIMEOUT_MS,
  );

  testIf(
    'refuses an unregistered agent and a wallet without FUND_MANAGER_ROLE before sending anything',
    async () => {
      const f = newFixture();
      const request = {
        agentId: f.agentId,
        asset: h.asset,
        deposit: 100n,
        dailyLimit: 100n,
      };
      const unregistered = await new VaultFunding(
        h.provider,
        h.fundManager,
        h.manifest,
      ).inspect(f.agentId, h.asset);
      expect(VaultFunding.problems(request, unregistered).join(' ')).toContain(
        'not registered on the Registry',
      );

      await registerFixture(h, f);
      const outsider = await new VaultFunding(
        h.provider,
        h.depositor,
        h.manifest,
      ).inspect(f.agentId, h.asset);
      expect(VaultFunding.problems(request, outsider).join(' ')).toContain(
        'does not hold FUND_MANAGER_ROLE',
      );
    },
    TEST_TIMEOUT_MS,
  );
});

/**
 * ADR-0018 B7 end to end: the approvals service issues the signing payload and verifies the
 * approver's signature (on-chain approver read included), the settlement evidence reader re-checks
 * the signer, and the production adapters authorize and pay with the stored signature. Only the
 * database is replaced, by in-memory repositories; the chain is real.
 */
describe('Signed REVIEW approvals (ADR-0018 B7) against Anvil', () => {
  const APPROVER_SUBJECT = 'auth0|approver';
  const AMOUNT = 2000n;

  beforeAll(async () => {
    if (enabled) {
      opened = await openHarness();
    }
  }, TEST_TIMEOUT_MS);

  afterAll(() => {
    opened?.provider.destroy();
  });

  type Flow = {
    approvals: InMemoryApprovalRepository;
    wallets: InMemoryWalletRepository;
    access: InMemoryWorkspaceAccess;
    service: ApprovalsService;
    evidence: PrismaApprovalEvidenceReader;
    approvalId: string;
  };

  /** A PENDING REVIEW approval for the fixture's payment, with the approver's wallet linked. */
  async function openFlow(h: Harness, f: Fixture): Promise<Flow> {
    const values = {
      ...connectionValues(),
      PAYMENT_MANAGER_MODE: 'rpc-v2',
      AEGORA_ASSET_ADDRESS_MAP: JSON.stringify({
        [`${NETWORK}:${ASSET_SYMBOL}`]: h.asset,
      }),
    };
    const config = configFrom(values);
    const approvalId = `appr-${f.suffix}`;

    // The payment request row the signing adapter reads; everything else is real.
    const prisma = {
      approvalRequest: {
        findFirst: async () => ({
          policyHash: f.policyHash,
          policyVersion: 1,
          paymentRequest: {
            id: f.paymentId,
            workspaceId: f.workspaceId,
            agentId: f.agentId,
            providerId: f.providerId,
            payToSnapshot: f.payTo,
            asset: ASSET_SYMBOL,
            network: NETWORK,
            amountBaseUnits: AMOUNT.toString(),
            requestFingerprint: f.requestFingerprint,
          },
        }),
      },
    } as unknown as PrismaService;

    const approvals = new InMemoryApprovalRepository();
    const wallets = new InMemoryWalletRepository();
    const access = new InMemoryWorkspaceAccess();
    access.seed({
      workspaceId: f.workspaceId,
      userSubject: APPROVER_SUBJECT,
      role: 'ADMIN',
    });
    await wallets.upsertUserWallet({
      userSubject: APPROVER_SUBJECT,
      address: h.approver.address,
    });
    const signing = new PrismaApprovalSigningAdapter(prisma, config, wallets, {
      getApproverStatus: async () => 'none',
    });

    await approvals.create({
      id: approvalId,
      workspaceId: f.workspaceId,
      agentId: f.agentId,
      paymentRequestId: f.paymentId,
      policyDecisionId: `dec-${f.suffix}`,
      amountBaseUnits: AMOUNT.toString(),
      asset: ASSET_SYMBOL,
      network: NETWORK,
      providerId: f.providerId,
      category: null,
      reasonCodes: [],
      policyVersion: 1,
      policyHash: f.policyHash,
      expiresAt: new Date(Date.now() + 3600 * 1000),
    });

    return {
      approvals,
      wallets,
      access,
      service: new ApprovalsService(
        approvals,
        access,
        undefined,
        undefined,
        signing,
      ),
      evidence: new PrismaApprovalEvidenceReader(
        config,
        approvals,
        wallets,
        access,
      ),
      approvalId,
    };
  }

  /** What a browser wallet does: sign the JSON payload exactly as the API returned it. */
  async function signAndApprove(
    flow: Flow,
    f: Fixture,
    now = new Date(),
  ): Promise<void> {
    const payload = await flow.service.getSigningPayload({
      workspaceId: f.workspaceId,
      userSubject: APPROVER_SUBJECT,
      approvalId: flow.approvalId,
      now,
    });
    const signature = await signLikeWallet(harness().approver, payload);
    await flow.service.approve({
      workspaceId: f.workspaceId,
      userSubject: APPROVER_SUBJECT,
      approvalId: flow.approvalId,
      signature,
      now,
    });
  }

  /** The authorize input settlement sends, carrying the stored signatures and expiry. */
  async function settlementInput(
    h: Harness,
    f: Fixture,
    flow: Flow,
    amount = AMOUNT,
  ): Promise<PaymentManagerAuthorizeInput> {
    const evidence = await flow.evidence.loadVerifiedReviewEvidence({
      workspaceId: f.workspaceId,
      approvalId: flow.approvalId,
      now: new Date(),
    });
    if (!evidence) throw new Error('expected rpc-v2 evidence');
    return {
      ...authorizeInput(h, f, amount, {
        requiresApproval: true,
        expiresAt: evidence.authorizationExpiresAt,
      }),
      approvalRef: flow.approvalId,
      approvals: evidence.approvals,
    };
  }

  testIf(
    'signs the API payload, approves, settles, and moves the funds',
    async () => {
      const h = harness();
      const f = newFixture();
      await registerFixture(h, f);
      await enableApprover(h, f);
      await fundAgent(h, f, 5000n);
      const flow = await openFlow(h, f);

      await signAndApprove(flow, f);
      expect((await flow.approvals.findById(flow.approvalId))?.status).toBe(
        'APPROVED',
      );

      const input = await settlementInput(h, f, flow);
      await h.rpcManager.authorize(input);
      expect(
        (await h.adapters.manager.getAuthorization(f.paymentId)).approverCount,
      ).toBe(1);

      const paid = await h.vaultPayment.execute(
        executeInput(h, f, await recordAuthorization(h, input), AMOUNT),
      );
      expect(paid).toMatchObject({ outcome: 'SETTLED' });
      expect(await tokenBalance(h, f.payTo)).toBe(AMOUNT);
    },
    TEST_TIMEOUT_MS,
  );

  testIf(
    'the chain refuses the signature for a tampered amount',
    async () => {
      const h = harness();
      const f = newFixture();
      await registerFixture(h, f);
      await enableApprover(h, f);
      await fundAgent(h, f, 5000n);
      const flow = await openFlow(h, f);
      await signAndApprove(flow, f);

      const tampered = await settlementInput(h, f, flow, AMOUNT + 1n);
      await expect(h.rpcManager.authorize(tampered)).rejects.toBeDefined();
      expect(
        (await h.adapters.manager.getAuthorization(f.paymentId)).status,
      ).toBe(AUTH_STATUS.NONE);
      expect(await tokenBalance(h, f.payTo)).toBe(0n);
    },
    TEST_TIMEOUT_MS,
  );

  testIf(
    'settlement refuses a signer removed after signing, off chain and on chain',
    async () => {
      const h = harness();
      const f = newFixture();
      await registerFixture(h, f);
      await enableApprover(h, f);
      await fundAgent(h, f, 5000n);
      const flow = await openFlow(h, f);
      await signAndApprove(flow, f);
      const signed = await settlementInput(h, f, flow);

      // Off chain: the signer lost approvals:decide, so settlement stops before any chain write.
      flow.access.clear();
      await expect(
        flow.evidence.loadVerifiedReviewEvidence({
          workspaceId: f.workspaceId,
          approvalId: flow.approvalId,
          now: new Date(),
        }),
      ).rejects.toMatchObject({ code: ErrorCodes.PAYMENT_SETTLEMENT_DENIED });

      // On chain: with the approver deactivated, the stored signature no longer authorizes.
      await h.registry.setWorkspaceApprover({
        workspaceId: f.workspaceId,
        approver: h.approver.address,
        active: false,
      });
      await expect(h.rpcManager.authorize(signed)).rejects.toBeDefined();
      expect(await tokenBalance(h, f.payTo)).toBe(0n);
    },
    TEST_TIMEOUT_MS,
  );

  testIf(
    'an expired signing payload is refused at settlement and by the chain',
    async () => {
      const h = harness();
      const f = newFixture();
      await registerFixture(h, f);
      await enableApprover(h, f);
      await fundAgent(h, f, 5000n);
      const flow = await openFlow(h, f);

      // Issued and approved 61 minutes ago: the 60-minute signing payload has lapsed.
      const issued = new Date(Date.now() - 61 * 60 * 1000);
      await signAndApprove(flow, f, issued);
      await expect(
        flow.evidence.loadVerifiedReviewEvidence({
          workspaceId: f.workspaceId,
          approvalId: flow.approvalId,
          now: new Date(),
        }),
      ).rejects.toMatchObject({
        message: expect.stringContaining('DECISION_STALE'),
      });

      const approval = await flow.approvals.findById(flow.approvalId);
      const [stored] = await flow.approvals.listSignatures(flow.approvalId);
      await expect(
        h.rpcManager.authorize({
          ...authorizeInput(h, f, AMOUNT, {
            requiresApproval: true,
            expiresAt: approval!.authorizationExpiresAt!,
          }),
          approvalRef: flow.approvalId,
          approvals: [
            { approver: stored.approverAddress, signature: stored.signature },
          ],
        }),
      ).rejects.toBeDefined();
      expect(await tokenBalance(h, f.payTo)).toBe(0n);
    },
    TEST_TIMEOUT_MS,
  );

  testIf(
    "refuses another workspace's approver at approve time and on chain",
    async () => {
      const h = harness();
      const f = newFixture();
      const other = newFixture();
      await registerFixture(h, f);
      await registerFixture(h, other);
      // The approver serves the other workspace only.
      await enableApprover(h, other);
      await fundAgent(h, f, 5000n);
      const flow = await openFlow(h, f);

      const payload = await flow.service.getSigningPayload({
        workspaceId: f.workspaceId,
        userSubject: APPROVER_SUBJECT,
        approvalId: flow.approvalId,
      });
      const signature = await signLikeWallet(h.approver, payload);
      await expect(
        flow.service.approve({
          workspaceId: f.workspaceId,
          userSubject: APPROVER_SUBJECT,
          approvalId: flow.approvalId,
          signature,
        }),
      ).rejects.toMatchObject({
        code: ErrorCodes.APPROVER_NOT_REGISTERED,
        httpStatus: 409,
      });

      // Even sent straight to the chain, that signature does not authorize this workspace.
      const approval = await flow.approvals.findById(flow.approvalId);
      await expect(
        h.rpcManager.authorize({
          ...authorizeInput(h, f, AMOUNT, {
            requiresApproval: true,
            expiresAt: approval!.authorizationExpiresAt!,
          }),
          approvalRef: flow.approvalId,
          approvals: [{ approver: h.approver.address, signature }],
        }),
      ).rejects.toBeDefined();
      expect(await tokenBalance(h, f.payTo)).toBe(0n);
    },
    TEST_TIMEOUT_MS,
  );
});
