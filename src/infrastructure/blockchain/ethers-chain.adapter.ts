import { Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Contract, JsonRpcProvider, Wallet, ethers } from 'ethers';
import { readFileSync } from 'node:fs';
import path from 'node:path';
const registryArtifact = JSON.parse(
  readFileSync(path.resolve(__dirname, 'abi/AegoraRegistry.abi.json'), 'utf8'),
) as { abi: ethers.InterfaceAbi };
const managerArtifact = JSON.parse(
  readFileSync(
    path.resolve(__dirname, 'abi/AegoraPaymentManager.abi.json'),
    'utf8',
  ),
) as { abi: ethers.InterfaceAbi };
const vaultArtifact = JSON.parse(
  readFileSync(
    path.resolve(__dirname, 'abi/AegoraSpendVault.abi.json'),
    'utf8',
  ),
) as { abi: ethers.InterfaceAbi };
import type {
  AuthorizationView,
  ChainPort,
  ChainWriteResult,
  EntityStatus,
  ManagedEntityStatus,
  ReceiptView,
  SettlementTarget,
} from './chain.port';
import {
  ChainConfigError,
  ChainRevertError,
  ChainUncertainError,
} from './chain.errors';
import {
  normalizePolicyHash,
  toAgentBytes32,
  toPaymentBytes32,
  toProviderBytes32,
} from './chain-ids';

export function createChainProvider(
  rpcUrl: string,
  Provider: typeof JsonRpcProvider = JsonRpcProvider,
): JsonRpcProvider {
  return new Provider(rpcUrl, undefined, { cacheTimeout: -1 });
}

type Manifest = {
  chainId: number;
  contracts: Record<string, string>;
  settlementAsset: string;
  deploymentBlocks: Record<string, number>;
  roles: Record<string, Record<string, string>>;
};

/** Submission failures where the node may have accepted the transaction anyway. */
const UNKNOWN_SUBMISSION_CODES = new Set([
  'NETWORK_ERROR',
  'TIMEOUT',
  'SERVER_ERROR',
  'UNKNOWN_ERROR',
  'ECONNABORTED',
  'ECONNREFUSED',
  'ECONNRESET',
  'EPIPE',
  'ETIMEDOUT',
]);

function errorCode(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : '';
}

@Injectable()
export class EthersChainAdapter implements ChainPort, OnModuleInit {
  private provider!: JsonRpcProvider;
  private operator!: Wallet;
  private settlementSigner!: Wallet;
  private registry!: Contract;
  private manager!: Contract;
  private vault!: Contract;
  private manifest!: Manifest;
  private operatorQueue: Promise<unknown> = Promise.resolve();
  private settlementQueue: Promise<unknown> = Promise.resolve();

  constructor(private readonly config: ConfigService) {}

  async onModuleInit(): Promise<void> {
    const rpcUrl = this.config.get<string>('BLOCKCHAIN_RPC_URL');
    const chainId = this.config.get<string>('CHAIN_ID');
    const manifestPath = this.config.get<string>(
      'AEGORA_DEPLOYMENT_MANIFEST_PATH',
    );
    const operatorKey = this.config.get<string>('OPERATOR_PRIVATE_KEY');
    const settlementKey = this.config.get<string>(
      'SETTLEMENT_SIGNER_PRIVATE_KEY',
    );

    if (
      !rpcUrl ||
      !chainId ||
      !manifestPath ||
      !operatorKey ||
      !settlementKey
    ) {
      throw new ChainConfigError('Missing required ethers chain configuration');
    }
    if (operatorKey === settlementKey) {
      throw new ChainConfigError(
        'Operator and settlement signer keys must differ',
      );
    }

    this.provider = createChainProvider(rpcUrl);
    this.operator = new Wallet(operatorKey, this.provider);
    this.settlementSigner = new Wallet(settlementKey, this.provider);

    const resolvedManifest = path.isAbsolute(manifestPath)
      ? manifestPath
      : path.resolve(process.cwd(), manifestPath);
    this.manifest = JSON.parse(
      readFileSync(resolvedManifest, 'utf8'),
    ) as Manifest;

    const configuredChainId = Number(chainId);
    if (!Number.isInteger(configuredChainId) || configuredChainId <= 0) {
      throw new ChainConfigError('CHAIN_ID must be a positive integer');
    }
    const network = await this.provider.getNetwork();
    if (Number(network.chainId) !== configuredChainId) {
      throw new ChainConfigError(
        'RPC network chain id does not match CHAIN_ID',
      );
    }
    if (this.manifest.chainId !== configuredChainId) {
      throw new ChainConfigError('Manifest chainId does not match CHAIN_ID');
    }

    const required = [
      'AegoraRegistry',
      'AegoraPaymentManager',
      'AegoraSpendVault',
      'MockERC20',
    ];
    for (const name of required) {
      const address = this.manifest.contracts[name];
      if (!address) throw new ChainConfigError(`Manifest is missing ${name}`);
      if ((await this.provider.getCode(address)) === '0x') {
        throw new ChainConfigError(`No contract code at ${name}`);
      }
    }

    this.registry = new Contract(
      this.manifest.contracts.AegoraRegistry,
      registryArtifact.abi,
      this.operator,
    );
    this.manager = new Contract(
      this.manifest.contracts.AegoraPaymentManager,
      managerArtifact.abi,
      this.operator,
    );
    this.vault = new Contract(
      this.manifest.contracts.AegoraSpendVault,
      vaultArtifact.abi,
      this.settlementSigner,
    );

    const asset = await this.manager.settlementAsset();
    if (asset.toLowerCase() !== this.manifest.settlementAsset.toLowerCase()) {
      throw new ChainConfigError(
        'PaymentManager settlement asset does not match manifest',
      );
    }

    if (
      (await this.vault.paymentManager()).toLowerCase() !==
      this.manifest.contracts.AegoraPaymentManager.toLowerCase()
    ) {
      throw new ChainConfigError(
        'Vault paymentManager does not match manifest',
      );
    }
    if (
      (await this.vault.registry()).toLowerCase() !==
      this.manifest.contracts.AegoraRegistry.toLowerCase()
    ) {
      throw new ChainConfigError('Vault registry does not match manifest');
    }
    if (
      (await this.vault.settlementAsset()).toLowerCase() !==
      this.manifest.settlementAsset.toLowerCase()
    ) {
      throw new ChainConfigError(
        'Vault settlementAsset does not match manifest',
      );
    }

    const operatorAddress = await this.operator.getAddress();
    const settlementAddress = await this.settlementSigner.getAddress();
    const registrarRole = await this.registry.REGISTRAR_ROLE();
    const authorizerRole = await this.manager.AUTHORIZER_ROLE();
    const executorRole = await this.vault.EXECUTOR_ROLE();
    const settlerRole = await this.manager.SETTLER_ROLE();

    if (!(await this.registry.hasRole(registrarRole, operatorAddress))) {
      throw new ChainConfigError('Operator does not hold REGISTRAR_ROLE');
    }
    if (!(await this.manager.hasRole(authorizerRole, operatorAddress))) {
      throw new ChainConfigError('Operator does not hold AUTHORIZER_ROLE');
    }
    if (!(await this.vault.hasRole(executorRole, settlementAddress))) {
      throw new ChainConfigError(
        'Settlement signer does not hold EXECUTOR_ROLE',
      );
    }
    const vaultOperationalRoles = [
      'EXECUTOR_ROLE',
      'FUND_MANAGER_ROLE',
      'PAUSER_ROLE',
    ] as const;
    for (const [address, allowedRoles, signerName] of [
      [operatorAddress, new Set<string>(), 'Operator'],
      [settlementAddress, new Set(['EXECUTOR_ROLE']), 'Settlement signer'],
    ] as const) {
      for (const roleName of vaultOperationalRoles) {
        const role = await this.vault[roleName]();
        if (
          !allowedRoles.has(roleName) &&
          (await this.vault.hasRole(role, address))
        ) {
          throw new ChainConfigError(
            `${signerName} must not hold Vault ${roleName}`,
          );
        }
      }
    }
    if (
      !(await this.manager.hasRole(settlerRole, await this.vault.getAddress()))
    ) {
      throw new ChainConfigError('Vault does not hold SETTLER_ROLE');
    }
  }

  private enqueue<T>(
    signer: 'operator' | 'settlement',
    task: () => Promise<T>,
  ): Promise<T> {
    const queue =
      signer === 'operator' ? this.operatorQueue : this.settlementQueue;
    const next = queue.catch(() => undefined).then(task);
    if (signer === 'operator') this.operatorQueue = next;
    else this.settlementQueue = next;
    return next;
  }

  private readableRevert(
    error: unknown,
    contractName: string,
    functionName: string,
  ): ChainRevertError {
    const anyError = error as any;
    let reason = 'Transaction reverted';
    const data = anyError?.data ?? anyError?.error?.data;
    if (typeof data === 'string' && data !== '0x') {
      const iface =
        contractName === 'AegoraRegistry'
          ? this.registry.interface
          : contractName === 'AegoraPaymentManager'
            ? this.manager.interface
            : this.vault.interface;
      try {
        const parsed = iface.parseError(data);
        if (parsed) reason = parsed.signature;
      } catch {
        /* use fallback */
      }
    }
    const revertReason = anyError?.reason;
    const shortMessage = anyError?.shortMessage;
    if (typeof revertReason === 'string' && revertReason) reason = revertReason;
    else if (typeof shortMessage === 'string' && shortMessage) {
      const match = shortMessage.match(
        /reverted(?: with reason string )?['"]([^'"]+)['"]|reverted with custom error '([^']+)'/,
      );
      reason = match ? (match[1] ?? match[2]) : shortMessage;
    }
    return new ChainRevertError(reason, contractName, functionName);
  }

  private async findEventResult(
    contract: Contract,
    eventName: string,
    deploymentName: keyof Manifest['deploymentBlocks'],
    indexedTopics: string[],
    matches: (args: ethers.Result) => boolean,
  ): Promise<ChainWriteResult> {
    const event = contract.interface.getEvent(eventName);
    if (!event)
      throw new ChainConfigError(`${eventName} event missing from ABI`);
    const logs = await this.provider.getLogs({
      address: await contract.getAddress(),
      fromBlock: this.manifest.deploymentBlocks[deploymentName],
      toBlock: 'latest',
      topics: [event.topicHash, ...indexedTopics],
    });
    const match = [...logs].reverse().find((log) => {
      const parsed = contract.interface.parseLog(log);
      return parsed?.name === eventName && matches(parsed.args);
    });
    return {
      txHash: match?.transactionHash ?? null,
      blockNumber: match?.blockNumber ?? 0,
      alreadyDone: true,
    };
  }

  private async send(
    contract: Contract,
    signer: 'operator' | 'settlement',
    contractName: string,
    functionName: string,
    args: unknown[],
    timeoutMs = 30_000,
  ): Promise<ChainWriteResult> {
    return this.enqueue(signer, async () => {
      try {
        await contract[functionName].staticCall(...args);
      } catch (error) {
        throw this.readableRevert(error, contractName, functionName);
      }

      const wallet =
        signer === 'operator' ? this.operator : this.settlementSigner;
      const nonce = await this.provider.getTransactionCount(
        wallet.address,
        'pending',
      );
      let tx;
      try {
        tx = await contract[functionName](...args, { nonce });
      } catch (error) {
        if (UNKNOWN_SUBMISSION_CODES.has(errorCode(error))) {
          throw new ChainUncertainError('Submission outcome unknown');
        }
        throw this.readableRevert(error, contractName, functionName);
      }

      let receipt;
      let timeout: ReturnType<typeof setTimeout> | undefined;
      try {
        receipt = await Promise.race([
          tx.wait(),
          new Promise(
            (_, reject) =>
              (timeout = setTimeout(
                () =>
                  reject(new ChainUncertainError('Receipt timeout', tx.hash)),
                timeoutMs,
              )),
          ),
        ]);
      } catch (error) {
        if (error instanceof ChainUncertainError) throw error;
        // ethers rejects wait() for a mined transaction that reverted.
        const mined = (error as { receipt?: { status?: number } }).receipt;
        if (errorCode(error) === 'CALL_EXCEPTION' && mined?.status === 0) {
          throw new ChainRevertError(
            'Transaction reverted',
            contractName,
            functionName,
          );
        }
        throw new ChainUncertainError('Receipt unavailable', tx.hash);
      } finally {
        if (timeout) clearTimeout(timeout);
      }
      if (!receipt)
        throw new ChainUncertainError('Receipt unavailable', tx.hash);
      if (receipt.status === 0) {
        throw new ChainRevertError(
          'Transaction reverted',
          contractName,
          functionName,
        );
      }
      return {
        txHash: tx.hash,
        blockNumber: receipt.blockNumber,
        alreadyDone: false,
      };
    });
  }

  private contractStatus(status: bigint | number): EntityStatus {
    const value = Number(status);
    if (value === 0) return 'NONE';
    if (value === 1) return 'ACTIVE';
    if (value === 2) return 'PAUSED';
    if (value === 3) return 'REVOKED';
    throw new ChainRevertError(
      `Unknown entity status: ${value}`,
      'AegoraRegistry',
      'getAgent',
    );
  }

  async registerAgent(
    backendId: string,
    hardLimit: bigint,
    metadataHash: string,
  ): Promise<ChainWriteResult> {
    const id = toAgentBytes32(backendId);
    const agent = await this.registry.getAgent(id);
    if (Number(agent.status) !== 0) {
      return this.findEventResult(
        this.registry,
        'AgentRegistered',
        'AegoraRegistry',
        [id],
        (args) =>
          BigInt(args.hardLimitBaseUnits) === hardLimit &&
          String(args.metadataHash).toLowerCase() ===
            metadataHash.toLowerCase(),
      );
    }
    return this.send(
      this.registry,
      'operator',
      'AegoraRegistry',
      'registerAgent',
      [id, hardLimit, metadataHash],
    );
  }

  async setAgentStatus(
    backendId: string,
    status: ManagedEntityStatus,
  ): Promise<ChainWriteResult> {
    const id = toAgentBytes32(backendId);
    const agent = await this.registry.getAgent(id);
    const desired = status === 'ACTIVE' ? 1 : status === 'PAUSED' ? 2 : 3;
    if (Number(agent.status) !== 0 && Number(agent.status) === desired) {
      return this.findEventResult(
        this.registry,
        'AgentStatusUpdated',
        'AegoraRegistry',
        [id],
        (args) => Number(args.status) === desired,
      );
    }
    return this.send(
      this.registry,
      'operator',
      'AegoraRegistry',
      'setAgentStatus',
      [id, desired],
    );
  }

  async setAgentHardLimit(
    backendId: string,
    limit: bigint,
  ): Promise<ChainWriteResult> {
    const id = toAgentBytes32(backendId);
    const agent = await this.registry.getAgent(id);
    if (agent.hardLimitBaseUnits === limit)
      return this.findEventResult(
        this.registry,
        'AgentHardLimitUpdated',
        'AegoraRegistry',
        [id],
        (args) => BigInt(args.hardLimitBaseUnits) === limit,
      );
    return this.send(
      this.registry,
      'operator',
      'AegoraRegistry',
      'setAgentHardLimit',
      [id, limit],
    );
  }

  async registerProvider(
    backendId: string,
    payTo: string,
    metadataHash: string,
  ): Promise<ChainWriteResult> {
    const id = toProviderBytes32(backendId);
    const provider = await this.registry.getProvider(id);
    if (Number(provider.status) !== 0)
      return this.findEventResult(
        this.registry,
        'ProviderRegistered',
        'AegoraRegistry',
        [id],
        (args) =>
          String(args.payTo).toLowerCase() === payTo.toLowerCase() &&
          String(args.metadataHash).toLowerCase() ===
            metadataHash.toLowerCase(),
      );
    return this.send(
      this.registry,
      'operator',
      'AegoraRegistry',
      'registerProvider',
      [id, payTo, metadataHash],
    );
  }

  async setProviderStatus(
    backendId: string,
    status: ManagedEntityStatus,
  ): Promise<ChainWriteResult> {
    const id = toProviderBytes32(backendId);
    const provider = await this.registry.getProvider(id);
    const desired = status === 'ACTIVE' ? 1 : status === 'PAUSED' ? 2 : 3;
    if (Number(provider.status) === desired)
      return this.findEventResult(
        this.registry,
        'ProviderStatusUpdated',
        'AegoraRegistry',
        [id],
        (args) => Number(args.status) === desired,
      );
    return this.send(
      this.registry,
      'operator',
      'AegoraRegistry',
      'setProviderStatus',
      [id, desired],
    );
  }

  async setProviderPayTo(
    backendId: string,
    payTo: string,
  ): Promise<ChainWriteResult> {
    const id = toProviderBytes32(backendId);
    const provider = await this.registry.getProvider(id);
    if (Number(provider.status) === 0) {
      throw new ChainRevertError(
        'Registry: unknown provider',
        'AegoraRegistry',
        'setProviderPayTo',
      );
    }
    if (String(provider.payTo).toLowerCase() === payTo.toLowerCase()) {
      return this.findEventResult(
        this.registry,
        'ProviderPayToUpdated',
        'AegoraRegistry',
        [id],
        (args) => String(args.payTo).toLowerCase() === payTo.toLowerCase(),
      );
    }
    return this.send(
      this.registry,
      'operator',
      'AegoraRegistry',
      'setProviderPayTo',
      [id, payTo],
    );
  }

  async anchorPolicy(
    backendId: string,
    policyHash: string,
    version: bigint,
  ): Promise<ChainWriteResult> {
    const id = toAgentBytes32(backendId);
    const normalized = normalizePolicyHash(policyHash);
    const policy = await this.registry.getPolicy(id);
    if (
      policy.exists &&
      policy.policyHash.toLowerCase() === normalized &&
      BigInt(policy.version) === version
    ) {
      return this.findEventResult(
        this.registry,
        'PolicyAnchored',
        'AegoraRegistry',
        [id],
        (args) =>
          String(args.policyHash).toLowerCase() === normalized &&
          BigInt(args.version) === version,
      );
    }
    return this.send(
      this.registry,
      'operator',
      'AegoraRegistry',
      'anchorPolicy',
      [id, normalized, version],
    );
  }

  async revokePolicy(agentId: string): Promise<ChainWriteResult> {
    const id = toAgentBytes32(agentId);
    const policy = await this.registry.getPolicy(id);
    if (policy.exists && policy.revoked) {
      return this.findEventResult(
        this.registry,
        'PolicyRevoked',
        'AegoraRegistry',
        [id],
        (args) =>
          String(args.policyHash).toLowerCase() ===
            String(policy.policyHash).toLowerCase() &&
          BigInt(args.version) === BigInt(policy.version),
      );
    }
    return this.send(
      this.registry,
      'operator',
      'AegoraRegistry',
      'revokePolicy',
      [id],
    );
  }

  async setPolicyExpiry(
    agentId: string,
    expiresAt: bigint,
  ): Promise<ChainWriteResult> {
    const id = toAgentBytes32(agentId);
    const policy = await this.registry.getPolicy(id);
    if (
      policy.exists &&
      !policy.revoked &&
      BigInt(policy.expiresAt) === expiresAt
    ) {
      return this.findEventResult(
        this.registry,
        'PolicyExpirySet',
        'AegoraRegistry',
        [id],
        (args) =>
          BigInt(args.version) === BigInt(policy.version) &&
          BigInt(args.expiresAt) === expiresAt,
      );
    }
    return this.send(
      this.registry,
      'operator',
      'AegoraRegistry',
      'setPolicyExpiry',
      [id, expiresAt],
    );
  }

  async getSettlementTarget(): Promise<SettlementTarget> {
    return {
      chainId: this.manifest.chainId,
      asset: this.manifest.settlementAsset,
    };
  }

  async isPolicyActive(agentId: string): Promise<boolean> {
    return this.registry.isPolicyActive(toAgentBytes32(agentId));
  }

  async authorizePayment(input: {
    paymentId: string;
    agentId: string;
    providerId: string;
    payTo: string;
    amountBaseUnits: bigint;
    policyHash: string;
    policyVersion: bigint;
    approvalRef: string;
    expiresAt: bigint;
  }): Promise<ChainWriteResult> {
    const paymentId = toPaymentBytes32(input.paymentId);
    const existing = await this.manager.getAuthorization(paymentId);
    if (Number(existing.status) !== 0) {
      const normalizedPolicy = normalizePolicyHash(input.policyHash);
      const identical =
        Number(existing.status) === 1 &&
        existing.agentId.toLowerCase() ===
          toAgentBytes32(input.agentId).toLowerCase() &&
        existing.providerId.toLowerCase() ===
          toProviderBytes32(input.providerId).toLowerCase() &&
        existing.payTo.toLowerCase() === input.payTo.toLowerCase() &&
        existing.asset.toLowerCase() ===
          this.manifest.settlementAsset.toLowerCase() &&
        existing.amountBaseUnits === input.amountBaseUnits &&
        existing.policyHash.toLowerCase() === normalizedPolicy.toLowerCase() &&
        existing.policyVersion === input.policyVersion &&
        existing.approvalRef.toLowerCase() ===
          input.approvalRef.toLowerCase() &&
        existing.expiresAt === input.expiresAt;
      if (identical) {
        return this.findAuthorizationRecordedResult(paymentId, input);
      }
      throw new ChainRevertError(
        'PaymentManager: paymentId used or authorization fields changed',
        'AegoraPaymentManager',
        'authorize',
      );
    }

    const args = [
      paymentId,
      toAgentBytes32(input.agentId),
      toProviderBytes32(input.providerId),
      input.payTo,
      this.manifest.settlementAsset,
      input.amountBaseUnits,
      normalizePolicyHash(input.policyHash),
      input.policyVersion,
      input.approvalRef,
      input.expiresAt,
    ];
    return this.send(
      this.manager,
      'operator',
      'AegoraPaymentManager',
      'authorize',
      args,
    );
  }

  private async findAuthorizationRecordedResult(
    paymentId: string,
    input: {
      agentId: string;
      providerId: string;
      payTo: string;
      amountBaseUnits: bigint;
      policyHash: string;
      policyVersion: bigint;
      approvalRef: string;
      expiresAt: bigint;
    },
  ): Promise<ChainWriteResult> {
    const normalizedPolicy = normalizePolicyHash(input.policyHash);
    return this.findEventResult(
      this.manager,
      'AuthorizationRecorded',
      'AegoraPaymentManager',
      [paymentId],
      (args) =>
        String(args.agentId).toLowerCase() ===
          toAgentBytes32(input.agentId).toLowerCase() &&
        String(args.providerId).toLowerCase() ===
          toProviderBytes32(input.providerId).toLowerCase() &&
        String(args.payTo).toLowerCase() === input.payTo.toLowerCase() &&
        String(args.asset).toLowerCase() ===
          this.manifest.settlementAsset.toLowerCase() &&
        BigInt(args.amountBaseUnits) === input.amountBaseUnits &&
        String(args.policyHash).toLowerCase() === normalizedPolicy &&
        BigInt(args.policyVersion) === input.policyVersion &&
        String(args.approvalRef).toLowerCase() ===
          input.approvalRef.toLowerCase() &&
        BigInt(args.expiresAt) === input.expiresAt &&
        BigInt(args.chainId) === BigInt(this.manifest.chainId),
    );
  }

  async executePayment(
    paymentId: string,
    agentId: string,
    payTo: string,
    amount: bigint,
  ): Promise<ChainWriteResult> {
    const id = toPaymentBytes32(paymentId);
    const auth = await this.manager.getAuthorization(id);
    if (Number(auth.status) === 2) {
      return this.findEventResult(
        this.vault,
        'PaymentExecuted',
        'AegoraSpendVault',
        [id],
        (args) =>
          String(args.agentId).toLowerCase() ===
            toAgentBytes32(agentId).toLowerCase() &&
          String(args.payTo).toLowerCase() === payTo.toLowerCase() &&
          BigInt(args.amount) === amount,
      );
    }
    return this.send(
      this.vault,
      'settlement',
      'AegoraSpendVault',
      'executePayment',
      [id, toAgentBytes32(agentId), payTo, amount],
    );
  }

  async anchorEvidence(evidenceHash: string): Promise<ChainWriteResult> {
    if (!ethers.isHexString(evidenceHash, 32)) {
      throw new ChainConfigError('Evidence hash must be exactly 32 bytes');
    }
    const id = ethers.hexlify(evidenceHash).toLowerCase();
    if (await this.registry.hasEvidence(id))
      return this.findEventResult(
        this.registry,
        'EvidenceAnchored',
        'AegoraRegistry',
        [id],
        (args) => String(args.evidenceHash).toLowerCase() === id,
      );
    return this.send(
      this.registry,
      'operator',
      'AegoraRegistry',
      'anchorEvidence',
      [id],
    );
  }

  async anchorReceipt(
    receiptKey: string,
    receiptHash: string,
  ): Promise<ChainWriteResult> {
    if (!ethers.isHexString(receiptHash, 32)) {
      throw new ChainConfigError('Receipt hash must be exactly 32 bytes');
    }
    const key = toPaymentBytes32(receiptKey);
    const hash = ethers.hexlify(receiptHash).toLowerCase();
    if (await this.registry.receiptExists(key)) {
      const current = await this.registry.getReceipt(key);
      if (String(current.receiptHash).toLowerCase() !== hash) {
        throw new ChainRevertError(
          'Registry: receipt key exists with a different hash',
          'AegoraRegistry',
          'anchorReceipt',
        );
      }
      return this.findEventResult(
        this.registry,
        'ReceiptAnchored',
        'AegoraRegistry',
        [key],
        (args) => String(args.receiptHash).toLowerCase() === hash,
      );
    }
    return this.send(
      this.registry,
      'operator',
      'AegoraRegistry',
      'anchorReceipt',
      [key, hash],
    );
  }

  async receiptExists(receiptKey: string): Promise<boolean> {
    return this.registry.receiptExists(toPaymentBytes32(receiptKey));
  }

  async getReceipt(receiptKey: string): Promise<ReceiptView> {
    const receipt = await this.registry.getReceipt(
      toPaymentBytes32(receiptKey),
    );
    return {
      receiptHash: receipt.receiptHash,
      anchoredAt: BigInt(receipt.anchoredAt),
      anchoredBy: receipt.anchoredBy,
    };
  }

  async getAuthorization(paymentId: string): Promise<AuthorizationView> {
    const auth = await this.manager.getAuthorization(
      toPaymentBytes32(paymentId),
    );
    return {
      status: Number(auth.status),
      agentId: auth.agentId,
      providerId: auth.providerId,
      payTo: auth.payTo,
      asset: auth.asset,
      amountBaseUnits: BigInt(auth.amountBaseUnits),
      policyHash: auth.policyHash,
      policyVersion: BigInt(auth.policyVersion),
      approvalRef: auth.approvalRef,
      expiresAt: BigInt(auth.expiresAt),
      chainId: BigInt(auth.chainId),
      consumedAt: BigInt(auth.consumedAt),
    };
  }

  async isReadyForSettlement(
    paymentId: string,
    agentId: string,
    payTo: string,
    amount: bigint,
  ): Promise<boolean> {
    return await this.manager.isReadyForSettlement(
      toPaymentBytes32(paymentId),
      toAgentBytes32(agentId),
      payTo,
      this.manifest.settlementAsset,
      amount,
    );
  }

  async getBlockTimestamp(): Promise<bigint> {
    const block = await this.provider.getBlock('latest');
    if (!block) {
      throw new ChainUncertainError('The node returned no latest block');
    }
    return BigInt(block.timestamp);
  }
  async getVaultBalance(agentId: string): Promise<bigint> {
    return BigInt(await this.vault.balanceOf(toAgentBytes32(agentId)));
  }

  async getSpentToday(agentId: string): Promise<bigint> {
    return BigInt(await this.vault.spentToday(toAgentBytes32(agentId)));
  }

  async hasEvidence(evidenceHash: string): Promise<boolean> {
    return await this.registry.hasEvidence(normalizePolicyHash(evidenceHash));
  }

  async isVaultAgentRevoked(agentId: string): Promise<boolean> {
    return this.vault.isAgentRevoked(toAgentBytes32(agentId));
  }
}
