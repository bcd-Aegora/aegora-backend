import { ConfigService } from '@nestjs/config';
import { ethers } from 'ethers';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  createChainProvider,
  EthersChainAdapter,
} from './ethers-chain.adapter';
import { ChainRevertError } from './chain.errors';
import { InMemoryPaymentAuthorizationRepository } from '../../modules/payments/infrastructure/in-memory-payment-authorization.repository';
import { VaultPaymentAdapter } from '../../modules/payments/infrastructure/vault-payment.adapter';

type LocalManifest = {
  chainId: number;
  contracts: Record<string, string>;
  roles: {
    AegoraSpendVault: {
      FUND_MANAGER_ROLE: string;
    };
  };
};

describe('ethers chain integration', () => {
  const enabled = process.env.RUN_CHAIN_INTEGRATION === '1';
  const testIf = enabled ? it : it.skip;

  function integrationInputs(chainId = process.env.CHAIN_ID ?? '31337') {
    const manifestPath =
      process.env.AEGORA_DEPLOYMENT_MANIFEST_PATH ??
      path.resolve('../aegora-contracts/deployments/hardhat-31337.json');
    const operatorKey = process.env.OPERATOR_PRIVATE_KEY;
    const settlementKey = process.env.SETTLEMENT_SIGNER_PRIVATE_KEY;
    if (!operatorKey || !settlementKey) {
      throw new Error(
        'RUN_CHAIN_INTEGRATION=1 requires OPERATOR_PRIVATE_KEY and SETTLEMENT_SIGNER_PRIVATE_KEY',
      );
    }
    const configValues: Record<string, string> = {
      BLOCKCHAIN_RPC_URL:
        process.env.BLOCKCHAIN_RPC_URL ?? 'http://127.0.0.1:8545',
      CHAIN_ID: chainId,
      AEGORA_DEPLOYMENT_MANIFEST_PATH: manifestPath,
      OPERATOR_PRIVATE_KEY: operatorKey,
      SETTLEMENT_SIGNER_PRIVATE_KEY: settlementKey,
    };
    const config = {
      get: (name: string) => configValues[name],
    } as unknown as ConfigService;
    return { config, manifestPath, operatorKey, settlementKey };
  }

  testIf(
    'runs policy, payment, receipt and vault flows against local Hardhat',
    async () => {
      const { config, manifestPath, operatorKey, settlementKey } =
        integrationInputs();
      const manifest = JSON.parse(
        readFileSync(manifestPath, 'utf8'),
      ) as LocalManifest;
      const provider = createChainProvider(
        process.env.BLOCKCHAIN_RPC_URL ?? 'http://127.0.0.1:8545',
      );
      const adapter = new EthersChainAdapter(config);
      await adapter.onModuleInit();

      const restrictedAddresses = new Set([
        new ethers.Wallet(operatorKey).address.toLowerCase(),
        new ethers.Wallet(settlementKey).address.toLowerCase(),
      ]);
      const fundManagerAddress =
        manifest.roles.AegoraSpendVault.FUND_MANAGER_ROLE;
      if (restrictedAddresses.has(fundManagerAddress.toLowerCase())) {
        throw new Error(
          'Integration fund manager must not be the operator or settlement signer',
        );
      }
      const unlockedAccounts = await provider.listAccounts();
      const fundManager = unlockedAccounts.find(
        (account) =>
          account.address.toLowerCase() === fundManagerAddress.toLowerCase(),
      );
      if (!fundManager) {
        throw new Error(
          'Integration fund manager must be an unlocked local account',
        );
      }
      const funder = unlockedAccounts.find(
        (account) =>
          !restrictedAddresses.has(account.address.toLowerCase()) &&
          account.address.toLowerCase() !== fundManagerAddress.toLowerCase(),
      );
      if (!funder) {
        throw new Error(
          'Integration requires an unlocked funder account distinct from the adapter signers and fund manager',
        );
      }

      const suffix = `${Date.now()}-${Math.random()}`;
      const agentId = `integration-agent-${suffix}`;
      const revokedAgentId = `integration-revoked-agent-${suffix}`;
      const providerId = `integration-provider-${suffix}`;
      const paymentId = `integration-payment-${suffix}`;
      const revokedPaymentId = `integration-revoked-payment-${suffix}`;
      const agentBytes = ethers.id(agentId);
      const dbPolicyHash = 'a'.repeat(64);
      const revokedPolicyHash = 'b'.repeat(64);
      const payTo = '0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc';

      await adapter.registerAgent(agentId, 10_000n, ethers.ZeroHash);
      await adapter.registerProvider(providerId, payTo, ethers.ZeroHash);
      await adapter.anchorPolicy(agentId, dbPolicyHash, 1n);

      const latest = (await provider.getBlock('latest'))!;
      await expect(
        adapter.setPolicyExpiry(agentId, BigInt(latest.timestamp)),
      ).rejects.toMatchObject({
        reason: 'Registry: policy expiry in past',
      });
      await adapter.setPolicyExpiry(agentId, BigInt(latest.timestamp + 7200));
      await expect(adapter.isPolicyActive(agentId)).resolves.toBe(true);

      const vaultAbi = JSON.parse(
        readFileSync(
          path.resolve(__dirname, 'abi/AegoraSpendVault.abi.json'),
          'utf8',
        ),
      ).abi as ethers.InterfaceAbi;
      const tokenAbi = JSON.parse(
        readFileSync(path.resolve(__dirname, 'abi/MockERC20.abi.json'), 'utf8'),
      ).abi as ethers.InterfaceAbi;
      const vault = new ethers.Contract(
        manifest.contracts.AegoraSpendVault,
        vaultAbi,
        funder,
      );
      const fundManagerVault = new ethers.Contract(
        manifest.contracts.AegoraSpendVault,
        vaultAbi,
        fundManager,
      );
      const asset = new ethers.Contract(
        manifest.contracts.MockERC20,
        tokenAbi,
        funder,
      );
      const amount = 1000n;

      await (await asset.mint(await funder.getAddress(), amount)).wait();
      await (await asset.approve(await vault.getAddress(), amount)).wait();
      await (await vault.deposit(agentBytes, amount)).wait();
      await (await fundManagerVault.setDailyLimit(agentBytes, amount)).wait();

      const firstAuthorizationExpiry = BigInt(
        (await provider.getBlock('latest'))!.timestamp + 3600,
      );
      const authorization = {
        paymentId,
        agentId,
        providerId,
        payTo,
        amountBaseUnits: amount,
        policyHash: dbPolicyHash,
        policyVersion: 1n,
        approvalRef: ethers.ZeroHash,
        expiresAt: firstAuthorizationExpiry,
      };
      const firstAuthorization = await adapter.authorizePayment(authorization);
      const repeatedAuthorization =
        await adapter.authorizePayment(authorization);
      expect(repeatedAuthorization.alreadyDone).toBe(true);
      expect(repeatedAuthorization.txHash).toBe(firstAuthorization.txHash);
      expect(repeatedAuthorization.txHash).not.toBeNull();

      const firstExecute = await adapter.executePayment(
        paymentId,
        agentId,
        payTo,
        amount,
      );
      expect(firstExecute.alreadyDone).toBe(false);
      const repeatedExecute = await adapter.executePayment(
        paymentId,
        agentId,
        payTo,
        amount,
      );
      expect(repeatedExecute.alreadyDone).toBe(true);
      expect(repeatedExecute.txHash).toBe(firstExecute.txHash);
      await expect(
        new VaultPaymentAdapter(
          adapter,
          new InMemoryPaymentAuthorizationRepository(),
        ).findOutcome({
          paymentRequestId: paymentId,
          agentId,
          amountBaseUnits: amount.toString(),
        }),
      ).resolves.toMatchObject({
        outcome: 'SETTLED',
        settlementReference: firstExecute.txHash,
      });

      const receiptHash = ethers.id(`receipt-${suffix}`);
      const firstReceipt = await adapter.anchorReceipt(paymentId, receiptHash);
      expect(firstReceipt.alreadyDone).toBe(false);
      await expect(
        adapter.anchorReceipt(paymentId, receiptHash),
      ).resolves.toMatchObject({
        alreadyDone: true,
        txHash: firstReceipt.txHash,
      });
      await expect(
        adapter.anchorReceipt(paymentId, ethers.id(`different-${suffix}`)),
      ).rejects.toBeInstanceOf(ChainRevertError);
      await expect(adapter.receiptExists(paymentId)).resolves.toBe(true);
      await expect(adapter.getReceipt(paymentId)).resolves.toMatchObject({
        receiptHash,
      });

      await adapter.registerAgent(revokedAgentId, 10_000n, ethers.ZeroHash);
      await adapter.anchorPolicy(revokedAgentId, revokedPolicyHash, 1n);
      await adapter.revokePolicy(revokedAgentId);
      await expect(adapter.isPolicyActive(revokedAgentId)).resolves.toBe(false);
      await expect(
        adapter.authorizePayment({
          ...authorization,
          paymentId: revokedPaymentId,
          agentId: revokedAgentId,
          policyHash: revokedPolicyHash,
        }),
      ).rejects.toMatchObject({
        reason: 'PaymentManager: policy revoked',
      });

      await expect(adapter.isVaultAgentRevoked(agentId)).resolves.toBe(false);
      await adapter.anchorEvidence(ethers.id(`evidence-${suffix}`));
      await adapter.setAgentStatus(agentId, 'REVOKED');
      provider.destroy();
    },
  );

  testIf('startup rejects a wrong chain id', async () => {
    const { config } = integrationInputs('31338');
    await expect(
      new EthersChainAdapter(config).onModuleInit(),
    ).rejects.toThrow();
  });

  testIf('reconciles an unpaid authorization by block time', async () => {
    const { config } = integrationInputs();
    const adapter = new EthersChainAdapter(config);
    await adapter.onModuleInit();
    const provider = createChainProvider(
      process.env.BLOCKCHAIN_RPC_URL ?? 'http://127.0.0.1:8545',
    );
    const vault = new VaultPaymentAdapter(
      adapter,
      new InMemoryPaymentAuthorizationRepository(),
    );

    const suffix = `${Date.now()}-${Math.random()}`;
    const agentId = `integration-expiry-agent-${suffix}`;
    const providerId = `integration-expiry-provider-${suffix}`;
    const paymentId = `integration-expiry-payment-${suffix}`;
    const payTo = '0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc';
    const policyHash = 'd'.repeat(64);
    const query = {
      paymentRequestId: paymentId,
      agentId,
      amountBaseUnits: '1',
    };

    await adapter.registerAgent(agentId, 10_000n, ethers.ZeroHash);
    await adapter.registerProvider(providerId, payTo, ethers.ZeroHash);
    await adapter.anchorPolicy(agentId, policyHash, 1n);
    await adapter.authorizePayment({
      paymentId,
      agentId,
      providerId,
      payTo,
      amountBaseUnits: 1n,
      policyHash,
      policyVersion: 1n,
      approvalRef: ethers.ZeroHash,
      expiresAt: (await adapter.getBlockTimestamp()) + 60n,
    });

    await expect(vault.findOutcome(query)).resolves.toMatchObject({
      outcome: 'UNKNOWN',
    });

    await provider.send('evm_increaseTime', [120]);
    await provider.send('evm_mine', []);

    await expect(vault.findOutcome(query)).resolves.toMatchObject({
      outcome: 'FAILED',
    });
    provider.destroy();
  });

  testIf('authorize after revoked agent returns readable revert', async () => {
    const { config } = integrationInputs();
    const adapter = new EthersChainAdapter(config);
    await adapter.onModuleInit();

    const suffix = `${Date.now()}-${Math.random()}`;
    const agentId = `integration-revoked-agent-${suffix}`;
    const providerId = `integration-revoked-provider-${suffix}`;
    const payTo = '0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc';
    const policyHash = 'c'.repeat(64);

    await adapter.registerAgent(agentId, 10_000n, ethers.ZeroHash);
    await adapter.registerProvider(providerId, payTo, ethers.ZeroHash);
    await adapter.anchorPolicy(agentId, policyHash, 1n);
    await adapter.setAgentStatus(agentId, 'REVOKED');

    await expect(
      adapter.authorizePayment({
        paymentId: `integration-revoked-payment-${suffix}`,
        agentId,
        providerId,
        payTo,
        amountBaseUnits: 1n,
        policyHash,
        policyVersion: 1n,
        approvalRef: ethers.ZeroHash,
        expiresAt: BigInt(Math.floor(Date.now() / 1000) + 3600),
      }),
    ).rejects.toMatchObject({
      reason: 'PaymentManager: agent not active',
    });
  });
});
