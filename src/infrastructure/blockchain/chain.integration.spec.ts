import { ConfigService } from '@nestjs/config';
import { ethers } from 'ethers';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  createChainProvider,
  EthersChainAdapter,
} from './ethers-chain.adapter';
import { InMemoryPaymentAuthorizationRepository } from '../../modules/payments/infrastructure/in-memory-payment-authorization.repository';
import { VaultPaymentAdapter } from '../../modules/payments/infrastructure/vault-payment.adapter';
import { RpcEvidenceAnchorAdapter } from '../../modules/receipts/infrastructure/rpc-evidence-anchor.adapter';

type LocalManifest = {
  chainId: number;
  settlementAsset: string;
  contracts: Record<string, string>;
  roles: {
    AegoraSpendVault: {
      FUND_MANAGER_ROLE: string;
    };
  };
};

function loadAbi(name: string): ethers.InterfaceAbi {
  const parsed: unknown = JSON.parse(
    readFileSync(path.resolve(__dirname, `abi/${name}.abi.json`), 'utf8'),
  );
  if (
    parsed &&
    typeof parsed === 'object' &&
    !Array.isArray(parsed) &&
    'abi' in parsed
  ) {
    return parsed.abi as ethers.InterfaceAbi;
  }
  return parsed as ethers.InterfaceAbi;
}

describe('ethers chain integration', () => {
  const enabled = process.env.RUN_CHAIN_INTEGRATION === '1';
  const testIf = enabled ? it : it.skip;

  function integrationInputs(chainId = process.env.CHAIN_ID ?? '31337') {
    const manifestPath =
      process.env.AEGORA_DEPLOYMENT_MANIFEST_PATH ??
      path.resolve('../aegora-contracts/deployments/anvil-31337.json');
    const operatorKey = process.env.OPERATOR_PRIVATE_KEY;
    const authorizerKey = process.env.PAYMENT_AUTHORIZER_PRIVATE_KEY;
    const settlementKey = process.env.SETTLEMENT_SIGNER_PRIVATE_KEY;
    const evidenceKey = process.env.EVIDENCE_REGISTRAR_PRIVATE_KEY;
    if (!operatorKey || !authorizerKey || !settlementKey || !evidenceKey) {
      throw new Error(
        'RUN_CHAIN_INTEGRATION=1 requires OPERATOR_PRIVATE_KEY, PAYMENT_AUTHORIZER_PRIVATE_KEY, SETTLEMENT_SIGNER_PRIVATE_KEY, and EVIDENCE_REGISTRAR_PRIVATE_KEY',
      );
    }
    const configValues: Record<string, string> = {
      BLOCKCHAIN_RPC_URL:
        process.env.BLOCKCHAIN_RPC_URL ?? 'http://127.0.0.1:8545',
      CHAIN_ID: chainId,
      AEGORA_DEPLOYMENT_MANIFEST_PATH: manifestPath,
      OPERATOR_PRIVATE_KEY: operatorKey,
      PAYMENT_AUTHORIZER_PRIVATE_KEY: authorizerKey,
      SETTLEMENT_SIGNER_PRIVATE_KEY: settlementKey,
      EVIDENCE_REGISTRAR_PRIVATE_KEY: evidenceKey,
    };
    const config = {
      get: (name: string) => configValues[name],
    } as unknown as ConfigService;
    return {
      config,
      manifestPath,
      operatorKey,
      authorizerKey,
      settlementKey,
      evidenceKey,
    };
  }

  testIf(
    'runs policy, payment, receipt and vault flows against local Anvil',
    async () => {
      const {
        config,
        manifestPath,
        operatorKey,
        authorizerKey,
        settlementKey,
      } = integrationInputs();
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
        new ethers.Wallet(authorizerKey).address.toLowerCase(),
        new ethers.Wallet(settlementKey).address.toLowerCase(),
      ]);
      const fundManagerAddress =
        manifest.roles.AegoraSpendVault.FUND_MANAGER_ROLE;
      if (restrictedAddresses.has(fundManagerAddress.toLowerCase())) {
        throw new Error(
          'Integration fund manager must not be a Backend signer',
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
      const workspaceId = `integration-workspace-${suffix}`;
      const agentId = `integration-agent-${suffix}`;
      const revokedAgentId = `integration-revoked-agent-${suffix}`;
      const providerId = `integration-provider-${suffix}`;
      const paymentId = `integration-payment-${suffix}`;
      const revokedPaymentId = `integration-revoked-payment-${suffix}`;
      const agentBytes = ethers.id(agentId);
      const dbPolicyHash = 'a'.repeat(64);
      const revokedPolicyHash = 'b'.repeat(64);
      const payTo = '0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc';

      await adapter.registerAgent(workspaceId, agentId, ethers.ZeroHash);
      await adapter.setAgentAssetLimits(
        agentId,
        manifest.settlementAsset,
        10_000n,
        10_000n,
      );
      await adapter.registerProvider(
        workspaceId,
        providerId,
        payTo,
        ethers.ZeroHash,
      );
      await adapter.anchorPolicy(agentId, dbPolicyHash, 1n, 0n);

      const latest = (await provider.getBlock('latest'))!;
      await expect(
        adapter.setPolicyExpiry(agentId, BigInt(latest.timestamp)),
      ).rejects.toMatchObject({
        reason: 'InvalidPolicyExpiry(uint64)',
      });
      await adapter.setPolicyExpiry(agentId, BigInt(latest.timestamp + 7200));
      await expect(adapter.isPolicyActive(agentId)).resolves.toBe(true);

      const vaultAbi = loadAbi('AegoraSpendVault');
      const tokenAbi = loadAbi('MockERC20');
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
        manifest.settlementAsset,
        tokenAbi,
        funder,
      );
      const amount = 1000n;

      await (await asset.mint(await funder.getAddress(), amount)).wait();
      await (await asset.approve(await vault.getAddress(), amount)).wait();
      await (
        await vault.deposit(agentBytes, manifest.settlementAsset, amount)
      ).wait();
      await (
        await fundManagerVault.setDailyLimit(
          agentBytes,
          manifest.settlementAsset,
          amount,
        )
      ).wait();

      const firstAuthorizationExpiry = BigInt(
        (await provider.getBlock('latest'))!.timestamp + 3600,
      );
      const authorization = {
        paymentId,
        workspaceId,
        agentId,
        providerId,
        payTo,
        amountBaseUnits: amount,
        policyHash: dbPolicyHash,
        policyVersion: 1n,
        requestFingerprint: ethers.id(`request-${suffix}`),
        approvalRef: ethers.ZeroHash,
        expiresAt: firstAuthorizationExpiry,
        requiresApproval: false,
        approvers: [],
        approverSignatures: [],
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

      const evidence = new RpcEvidenceAnchorAdapter(config);
      const receiptHash = ethers.id(`receipt-${suffix}`);
      const evidenceResult = await evidence.anchor(paymentId, receiptHash);
      expect(evidenceResult.status).toBe('ANCHORED');
      const evidenceRegistry = new ethers.Contract(
        manifest.contracts.AegoraEvidenceRegistry,
        loadAbi('AegoraEvidenceRegistry'),
        provider,
      );
      const anchoredReceipt = await evidenceRegistry.getReceipt(
        ethers.id(paymentId),
      );
      expect(anchoredReceipt[0]).toBe(receiptHash);

      await adapter.registerAgent(workspaceId, revokedAgentId, ethers.ZeroHash);
      await adapter.anchorPolicy(revokedAgentId, revokedPolicyHash, 1n, 0n);
      await adapter.revokePolicy(revokedAgentId);
      await expect(adapter.isPolicyActive(revokedAgentId)).resolves.toBe(false);
      await expect(
        adapter.authorizePayment({
          ...authorization,
          paymentId: revokedPaymentId,
          workspaceId,
          agentId: revokedAgentId,
          policyHash: revokedPolicyHash,
          requestFingerprint: ethers.id(`revoked-request-${suffix}`),
        }),
      ).rejects.toMatchObject({
        reason: 'PolicyNotLive(bytes32)',
      });

      await expect(adapter.isVaultAgentRevoked(agentId)).resolves.toBe(false);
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
    const workspaceId = `integration-expiry-workspace-${suffix}`;
    const providerId = `integration-expiry-provider-${suffix}`;
    const paymentId = `integration-expiry-payment-${suffix}`;
    const payTo = '0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc';
    const policyHash = 'd'.repeat(64);
    const query = {
      paymentRequestId: paymentId,
      agentId,
      amountBaseUnits: '1',
    };

    await adapter.registerAgent(workspaceId, agentId, ethers.ZeroHash);
    await adapter.setAgentAssetLimits(
      agentId,
      (await adapter.getSettlementTarget()).asset,
      10_000n,
      10_000n,
    );
    await adapter.registerProvider(
      workspaceId,
      providerId,
      payTo,
      ethers.ZeroHash,
    );
    await adapter.anchorPolicy(agentId, policyHash, 1n, 0n);
    await adapter.authorizePayment({
      paymentId,
      workspaceId,
      agentId,
      providerId,
      payTo,
      amountBaseUnits: 1n,
      policyHash,
      policyVersion: 1n,
      requestFingerprint: ethers.id(`request-${suffix}`),
      approvalRef: ethers.ZeroHash,
      expiresAt: (await adapter.getBlockTimestamp()) + 60n,
      requiresApproval: false,
      approvers: [],
      approverSignatures: [],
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
    const workspaceId = `integration-revoked-workspace-${suffix}`;
    const providerId = `integration-revoked-provider-${suffix}`;
    const payTo = '0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc';
    const policyHash = 'c'.repeat(64);

    await adapter.registerAgent(workspaceId, agentId, ethers.ZeroHash);
    await adapter.setAgentAssetLimits(
      agentId,
      (await adapter.getSettlementTarget()).asset,
      10_000n,
      10_000n,
    );
    await adapter.registerProvider(
      workspaceId,
      providerId,
      payTo,
      ethers.ZeroHash,
    );
    await adapter.anchorPolicy(agentId, policyHash, 1n, 0n);
    await adapter.setAgentStatus(agentId, 'REVOKED');

    await expect(
      adapter.authorizePayment({
        paymentId: `integration-revoked-payment-${suffix}`,
        workspaceId,
        agentId,
        providerId,
        payTo,
        amountBaseUnits: 1n,
        policyHash,
        policyVersion: 1n,
        requestFingerprint: ethers.id(`request-${suffix}`),
        approvalRef: ethers.ZeroHash,
        expiresAt: BigInt(Math.floor(Date.now() / 1000) + 3600),
        requiresApproval: false,
        approvers: [],
        approverSignatures: [],
      }),
    ).rejects.toMatchObject({
      reason: 'AgentNotActive(bytes32)',
    });
  });
});
