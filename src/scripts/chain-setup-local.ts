import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { Contract, JsonRpcProvider, id } from 'ethers';
import { AppModule } from '../app.module';
import { toAgentBytes32 } from '../infrastructure/blockchain/chain-ids';
import {
  CHAIN_PORT,
  type ChainPort,
} from '../infrastructure/blockchain/chain.port';
import {
  ASSET_ADDRESS_RESOLVER_PORT,
  PAYTO_RESOLVER_PORT,
  type AssetAddressResolverPort,
  type PayToResolverPort,
} from '../modules/payments/ports/payto.resolver.port';
import {
  SETTLEMENT_CONTEXT_PORT,
  type SettlementContextPort,
} from '../modules/payments/ports/settlement-context.port';

/** 1,000 tokens at the test token's 6 decimals. */
const TEST_LIMIT = 1_000_000_000n;

/**
 * LOCAL TEST CHAIN ONLY. Registers and funds what one payment request needs
 * before it can settle on chain: agent, provider, policy anchor, vault balance
 * and daily limit. Agent create/pause/resume/revoke now enqueue Registry sync
 * (ADR-0011); this script still covers provider, policy and vault funding.
 *
 *   npm run chain:setup -- <paymentRequestId>
 *
 * Uses the same .env as the API (CHAIN_ADAPTER=ethers) and a built `dist`.
 */
async function main(): Promise<void> {
  const paymentRequestId = process.argv[2];
  if (!paymentRequestId) {
    throw new Error('Usage: npm run chain:setup -- <paymentRequestId>');
  }

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error'],
    abortOnError: false,
  });
  try {
    const config = app.get(ConfigService);
    const rpcUrl = config.get<string>('BLOCKCHAIN_RPC_URL') ?? '';
    // Checked before any write: this script funds and registers freely.
    if (
      config.get<string>('CHAIN_ADAPTER') !== 'ethers' ||
      config.get<string>('CHAIN_ID') !== '31337' ||
      !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(rpcUrl).hostname)
    ) {
      throw new Error(
        'Refusing to run: needs CHAIN_ADAPTER=ethers, CHAIN_ID=31337 and a localhost BLOCKCHAIN_RPC_URL',
      );
    }

    const loose = { strict: false };
    const context = await app
      .get<SettlementContextPort>(SETTLEMENT_CONTEXT_PORT, loose)
      .findByPaymentRequestId(paymentRequestId);
    if (!context) {
      throw new Error(
        `No payment request with a decision: ${paymentRequestId}`,
      );
    }

    const chain = app.get<ChainPort>(CHAIN_PORT, loose);
    const target = await chain.getSettlementTarget();
    const asset = await app
      .get<AssetAddressResolverPort>(ASSET_ADDRESS_RESOLVER_PORT, loose)
      .resolve(context.asset, context.network)
      .catch(() => null);
    if (asset?.toLowerCase() !== target.asset.toLowerCase()) {
      throw new Error(
        `Point ${context.asset} at the test token, then restart the API:\n` +
          `AEGORA_ASSET_ADDRESS_MAP={"${context.network}:${context.asset}":"${target.asset}"}`,
      );
    }
    const payTo = await app
      .get<PayToResolverPort>(PAYTO_RESOLVER_PORT, loose)
      .resolve(context.workspaceId, context.providerId);

    const amount = BigInt(context.amountBaseUnits);
    const limit = amount > TEST_LIMIT ? amount : TEST_LIMIT;
    const metadata = id('aegora:local-setup');

    await chain.registerAgent(context.agentId, limit, metadata);
    await chain.setAgentHardLimit(context.agentId, limit);
    const provider = await chain.registerProvider(
      context.providerId,
      payTo,
      metadata,
    );
    if (provider.alreadyDone && !provider.txHash) {
      throw new Error(
        `Provider "${context.providerId}" is already registered on chain with other details. Restart the local chain and deploy again.`,
      );
    }
    await chain.anchorPolicy(
      context.agentId,
      context.policyHash,
      BigInt(context.policyVersion),
    );

    await fundVault(config, rpcUrl, chain, context.agentId, limit);

    process.stdout.write(
      `Ready for ${paymentRequestId}\n` +
        `  recipient      ${payTo}\n` +
        `  amount         ${context.amountBaseUnits} base units\n` +
        `  vault balance  ${await chain.getVaultBalance(context.agentId)} base units\n` +
        `If this request was already tried more than 15 minutes ago, submit a new one.\n`,
    );
  } finally {
    await app.close();
  }
}

/** The local node signs for its own accounts, so no key is read here. */
async function fundVault(
  config: ConfigService,
  rpcUrl: string,
  chain: ChainPort,
  agentId: string,
  limit: bigint,
): Promise<void> {
  const manifest = JSON.parse(
    readFileSync(
      path.resolve(
        process.cwd(),
        config.get<string>('AEGORA_DEPLOYMENT_MANIFEST_PATH') ?? '',
      ),
      'utf8',
    ),
  ) as {
    contracts: { AegoraSpendVault: string };
    settlementAsset: string;
    roles: { AegoraSpendVault: { FUND_MANAGER_ROLE: string } };
  };

  const rpc = new JsonRpcProvider(rpcUrl, undefined, { cacheTimeout: -1 });
  try {
    const signer = await rpc.getSigner(
      manifest.roles.AegoraSpendVault.FUND_MANAGER_ROLE,
    );
    const vaultAddress = manifest.contracts.AegoraSpendVault;
    const token = new Contract(
      manifest.settlementAsset,
      ['function mint(address,uint256)', 'function approve(address,uint256)'],
      signer,
    );
    const vault = new Contract(
      vaultAddress,
      [
        'function deposit(bytes32,uint256)',
        'function setDailyLimit(bytes32,uint256)',
      ],
      signer,
    );
    const send = async (
      contract: Contract,
      name: string,
      args: unknown[],
    ): Promise<void> => {
      const tx = await contract.getFunction(name).send(...args);
      await tx.wait();
    };

    const shortfall = limit - (await chain.getVaultBalance(agentId));
    if (shortfall > 0n) {
      await send(token, 'mint', [await signer.getAddress(), shortfall]);
      await send(token, 'approve', [vaultAddress, shortfall]);
      await send(vault, 'deposit', [toAgentBytes32(agentId), shortfall]);
    }
    // The limit counts today's spending, so leave a full limit of room.
    await send(vault, 'setDailyLimit', [
      toAgentBytes32(agentId),
      (await chain.getSpentToday(agentId)) + limit,
    ]);
  } finally {
    rpc.destroy();
  }
}

void main()
  .then(() => process.exit(0))
  .catch((error: unknown) => {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exit(1);
  });
