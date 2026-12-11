import { Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Contract, JsonRpcProvider, Wallet, ethers } from 'ethers';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type {
  AgentAssetLimit,
  AuthorizationView,
  ChainIdentity,
  ChainPort,
  ChainWriteResult,
  EntityStatus,
  ManagedEntityStatus,
  PaymentApprovalDomain,
  PolicyAnchorView,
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
  toWorkspaceBytes32,
} from './chain-ids';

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

const registryAbi = loadAbi('AegoraRegistry');
const managerAbi = loadAbi('AegoraPaymentManager');
const vaultAbi = loadAbi('AegoraSpendVault');

export function createChainProvider(
  rpcUrl: string,
  Provider: typeof JsonRpcProvider = JsonRpcProvider,
): JsonRpcProvider {
  return new Provider(rpcUrl, undefined, { cacheTimeout: -1 });
}

type Manifest = {
  chainId: number;
  contracts: Record<string, string>;
  settlementAsset?: string;
  deploymentBlocks?: Record<string, number>;
  roles?: Record<string, Record<string, string>>;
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
  private authorizer!: Wallet;
  private settlementSigner!: Wallet;
  private registry!: Contract;
  private manager!: Contract;
  private vault!: Contract;
  private manifest!: Manifest;
  private settlementAsset!: string;
  private operatorQueue: Promise<unknown> = Promise.resolve();
  private authorizerQueue: Promise<unknown> = Promise.resolve();
  private settlementQueue: Promise<unknown> = Promise.resolve();

  constructor(private readonly config: ConfigService) {}

  async onModuleInit(): Promise<void> {
    const rpcUrl = this.config.get<string>('BLOCKCHAIN_RPC_URL');
    const chainId = this.config.get<string>('CHAIN_ID');
    const manifestPath = this.config.get<string>(
      'AEGORA_DEPLOYMENT_MANIFEST_PATH',
    );
    const operatorKey = this.config.get<string>('OPERATOR_PRIVATE_KEY');
    const configuredAuthorizerKey =
      this.config.get<string>('PAYMENT_AUTHORIZER_PRIVATE_KEY')?.trim() ||
      undefined;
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
    const authorizerKey = configuredAuthorizerKey ?? operatorKey;
    if (operatorKey === settlementKey) {
      throw new ChainConfigError(
        'Operator and settlement signer keys must differ',
      );
    }
    if (authorizerKey === settlementKey) {
      throw new ChainConfigError(
        'Payment authorizer and settlement signer keys must differ',
      );
    }

    this.provider = createChainProvider(rpcUrl);
    this.operator = new Wallet(operatorKey, this.provider);
    this.authorizer = new Wallet(authorizerKey, this.provider);
    this.settlementSigner = new Wallet(settlementKey, this.provider);

    const resolvedManifest = path.isAbsolute(manifestPath)
      ? manifestPath
      : path.resolve(process.cwd(), manifestPath);
    this.manifest = JSON.parse(
      readFileSync(resolvedManifest, 'utf8'),
    ) as Manifest;
    this.settlementAsset =
      this.config.get<string>('AEGORA_SETTLEMENT_ASSET_ADDRESS')?.trim() ||
      this.manifest.settlementAsset ||
      '';
    if (!ethers.isAddress(this.settlementAsset)) {
      throw new ChainConfigError(
        'Set AEGORA_SETTLEMENT_ASSET_ADDRESS or include settlementAsset in the deployment manifest',
      );
    }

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
      registryAbi,
      this.operator,
    );
    this.manager = new Contract(
      this.manifest.contracts.AegoraPaymentManager,
      managerAbi,
      this.authorizer,
    );
    this.vault = new Contract(
      this.manifest.contracts.AegoraSpendVault,
      vaultAbi,
      this.settlementSigner,
    );

    if (!(await this.registry.isAssetAllowed(this.settlementAsset))) {
      throw new ChainConfigError(
        'Configured settlement asset is not allowlisted in AegoraRegistry',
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
    const operatorAddress = await this.operator.getAddress();
    const authorizerAddress = await this.authorizer.getAddress();
    const settlementAddress = await this.settlementSigner.getAddress();
    if (
      authorizerAddress.toLowerCase() === settlementAddress.toLowerCase() ||
      (configuredAuthorizerKey &&
        authorizerAddress.toLowerCase() === operatorAddress.toLowerCase())
    ) {
      throw new ChainConfigError(
        'Backend signer keys must use separate operational role addresses',
      );
    }
    const registrarRole = await this.registry.REGISTRAR_ROLE();
    const authorizerRole = await this.manager.AUTHORIZER_ROLE();
    const executorRole = await this.vault.EXECUTOR_ROLE();
    const settlerRole = await this.manager.SETTLER_ROLE();

    if (!(await this.registry.hasRole(registrarRole, operatorAddress))) {
      throw new ChainConfigError('Operator does not hold REGISTRAR_ROLE');
    }
    if (!(await this.manager.hasRole(authorizerRole, authorizerAddress))) {
      throw new ChainConfigError(
        'Payment authorizer does not hold AUTHORIZER_ROLE',
      );
    }
    if (
      authorizerAddress.toLowerCase() !== operatorAddress.toLowerCase() &&
      (await this.registry.hasRole(registrarRole, authorizerAddress))
    ) {
      throw new ChainConfigError(
        'Payment authorizer must not hold REGISTRAR_ROLE',
      );
    }
    if (
      authorizerAddress.toLowerCase() !== operatorAddress.toLowerCase() &&
      (await this.manager.hasRole(authorizerRole, operatorAddress))
    ) {
      throw new ChainConfigError('Operator must not hold AUTHORIZER_ROLE');
    }
    if (await this.registry.hasRole(registrarRole, settlementAddress)) {
      throw new ChainConfigError(
        'Settlement signer must not hold REGISTRAR_ROLE',
      );
    }
    if (await this.manager.hasRole(authorizerRole, settlementAddress)) {
      throw new ChainConfigError(
        'Settlement signer must not hold AUTHORIZER_ROLE',
      );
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
      [authorizerAddress, new Set<string>(), 'Payment authorizer'],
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
    signer: 'operator' | 'authorizer' | 'settlement',
    task: () => Promise<T>,
  ): Promise<T> {
    const sharedOperatorKey =
      signer === 'authorizer' &&
      this.authorizer.address.toLowerCase() ===
        this.operator.address.toLowerCase();
    const queue =
      signer === 'settlement'
        ? this.settlementQueue
        : signer === 'operator' || sharedOperatorKey
          ? this.operatorQueue
          : this.authorizerQueue;
    const next = queue.catch(() => undefined).then(task);
    if (signer === 'settlement') {
      this.settlementQueue = next;
    } else if (signer === 'operator' || sharedOperatorKey) {
      this.operatorQueue = next;
      if (sharedOperatorKey) this.authorizerQueue = next;
    } else {
      this.authorizerQueue = next;
    }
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
    deploymentName:
      'AegoraRegistry' | 'AegoraPaymentManager' | 'AegoraSpendVault',
    indexedTopics: string[],
    matches: (args: ethers.Result) => boolean,
  ): Promise<ChainWriteResult> {
    const event = contract.interface.getEvent(eventName);
    if (!event)
      throw new ChainConfigError(`${eventName} event missing from ABI`);
    const logs = await this.provider.getLogs({
      address: await contract.getAddress(),
      fromBlock: this.manifest.deploymentBlocks?.[deploymentName] ?? 0,
      toBlock: 'latest',
      topics: [
        event.topicHash,
        ...indexedTopics.map((topic) => ethers.zeroPadValue(topic, 32)),
      ],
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
    signer: 'operator' | 'authorizer' | 'settlement',
    contractName: string,
    functionName: string,
    args: unknown[],
    timeoutMs = 30_000,
  ): Promise<ChainWriteResult> {
    return this.enqueue(signer, async () => {
      const method = contract.getFunction(functionName);
      try {
        await method.staticCall(...args);
      } catch (error) {
        throw this.readableRevert(error, contractName, functionName);
      }

      const wallet = {
        operator: this.operator,
        authorizer: this.authorizer,
        settlement: this.settlementSigner,
      }[signer];
      const nonce = await this.provider.getTransactionCount(
        wallet.address,
        'pending',
      );
      let tx;
      try {
        tx = await method(...args, { nonce });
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
    workspaceId: string,
    backendId: string,
    metadataHash: string,
  ): Promise<ChainWriteResult> {
    const id = toAgentBytes32(backendId);
    const workspace = toWorkspaceBytes32(workspaceId);
    const agent = await this.registry.getAgent(id);
    if (Number(agent.status) !== 0) {
      if (
        String(agent.workspaceId).toLowerCase() !== workspace.toLowerCase() ||
        String(agent.metadataHash).toLowerCase() !== metadataHash.toLowerCase()
      ) {
        throw new ChainRevertError(
          'Registry: agent exists with different registration',
          'AegoraRegistry',
          'registerAgent',
        );
      }
      return this.findEventResult(
        this.registry,
        'AgentRegistered',
        'AegoraRegistry',
        [id],
        (args) =>
          String(args.workspaceId).toLowerCase() === workspace.toLowerCase() &&
          String(args.metadataHash).toLowerCase() ===
            metadataHash.toLowerCase(),
      );
    }
    return this.send(
      this.registry,
      'operator',
      'AegoraRegistry',
      'registerAgent',
      [workspace, id, metadataHash],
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
        'AgentStatusChanged',
        'AegoraRegistry',
        [id],
        (args) => Number(args.to) === desired,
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

  async setAgentAssetLimits(
    backendId: string,
    asset: string,
    hardLimitBaseUnits: bigint,
    autonomousLimitBaseUnits: bigint,
  ): Promise<ChainWriteResult> {
    const id = toAgentBytes32(backendId);
    const current = await this.registry.getAgentAssetLimit(id, asset);
    if (
      Boolean(current.configured) &&
      BigInt(current.hardLimitBaseUnits) === hardLimitBaseUnits &&
      BigInt(current.autonomousLimitBaseUnits) === autonomousLimitBaseUnits
    ) {
      return this.findEventResult(
        this.registry,
        'AgentAssetLimitsSet',
        'AegoraRegistry',
        [id, asset],
        (args) =>
          BigInt(args.hardLimit) === hardLimitBaseUnits &&
          BigInt(args.autonomousLimit) === autonomousLimitBaseUnits,
      );
    }
    return this.send(
      this.registry,
      'operator',
      'AegoraRegistry',
      'setAgentAssetLimits',
      [id, asset, hardLimitBaseUnits, autonomousLimitBaseUnits],
    );
  }

  async registerProvider(
    workspaceId: string,
    backendId: string,
    payTo: string,
    metadataHash: string,
  ): Promise<ChainWriteResult> {
    const workspace = toWorkspaceBytes32(workspaceId);
    const id = toProviderBytes32(backendId);
    const provider = await this.registry.getProvider(workspace, id);
    if (Number(provider.status) !== 0) {
      if (
        String(provider.payTo).toLowerCase() !== payTo.toLowerCase() ||
        String(provider.metadataHash).toLowerCase() !==
          metadataHash.toLowerCase()
      ) {
        throw new ChainRevertError(
          'Registry: provider exists with different registration',
          'AegoraRegistry',
          'registerProvider',
        );
      }
    }
    if (Number(provider.status) !== 0)
      return this.findEventResult(
        this.registry,
        'ProviderRegistered',
        'AegoraRegistry',
        [workspace, id],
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
      [workspace, id, payTo, metadataHash],
    );
  }

  async setProviderStatus(
    workspaceId: string,
    backendId: string,
    status: ManagedEntityStatus,
  ): Promise<ChainWriteResult> {
    const workspace = toWorkspaceBytes32(workspaceId);
    const id = toProviderBytes32(backendId);
    const provider = await this.registry.getProvider(workspace, id);
    const desired = status === 'ACTIVE' ? 1 : status === 'PAUSED' ? 2 : 3;
    if (Number(provider.status) === desired)
      return this.findEventResult(
        this.registry,
        'ProviderStatusChanged',
        'AegoraRegistry',
        [workspace, id],
        (args) => Number(args.to) === desired,
      );
    return this.send(
      this.registry,
      'operator',
      'AegoraRegistry',
      'setProviderStatus',
      [workspace, id, desired],
    );
  }

  async setProviderPayTo(
    workspaceId: string,
    backendId: string,
    payTo: string,
  ): Promise<ChainWriteResult> {
    const workspace = toWorkspaceBytes32(workspaceId);
    const id = toProviderBytes32(backendId);
    const provider = await this.registry.getProvider(workspace, id);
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
        [workspace, id],
        (args) => String(args.newPayTo).toLowerCase() === payTo.toLowerCase(),
      );
    }
    return this.send(
      this.registry,
      'operator',
      'AegoraRegistry',
      'setProviderPayTo',
      [workspace, id, payTo],
    );
  }

  async anchorPolicy(
    backendId: string,
    policyHash: string,
    version: bigint,
    expiresAt: bigint,
  ): Promise<ChainWriteResult> {
    const id = toAgentBytes32(backendId);
    const normalized = normalizePolicyHash(policyHash);
    const policy = await this.registry.getPolicy(id);
    if (
      policy.exists &&
      policy.policyHash.toLowerCase() === normalized &&
      BigInt(policy.version) === version &&
      BigInt(policy.expiresAt) === expiresAt
    ) {
      return this.findEventResult(
        this.registry,
        'PolicyAnchored',
        'AegoraRegistry',
        [id],
        (args) =>
          String(args.policyHash).toLowerCase() === normalized &&
          BigInt(args.version) === version &&
          BigInt(args.expiresAt) === expiresAt,
      );
    }
    return this.send(
      this.registry,
      'operator',
      'AegoraRegistry',
      'anchorPolicy',
      [id, normalized, version, expiresAt],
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
        () => true,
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
        'PolicyExpiryChanged',
        'AegoraRegistry',
        [id],
        (args) => BigInt(args.expiresAt) === expiresAt,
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
      asset: this.settlementAsset,
    };
  }

  async getRegistryIdentity(): Promise<ChainIdentity> {
    const network = await this.provider.getNetwork();
    return {
      chainId: Number(network.chainId),
      registryAddress: await this.registry.getAddress(),
      configuredChainId: Number(this.config.get<string>('CHAIN_ID')),
      configuredRegistryAddress: this.manifest.contracts.AegoraRegistry,
    };
  }

  async getPolicyAnchor(agentId: string): Promise<PolicyAnchorView> {
    const policy = await this.registry.getPolicy(toAgentBytes32(agentId));
    return {
      exists: Boolean(policy.exists),
      policyHash: String(policy.policyHash),
      version: BigInt(policy.version),
      expiresAt: BigInt(policy.expiresAt),
      revoked: Boolean(policy.revoked),
    };
  }

  async isAssetAllowed(asset: string): Promise<boolean> {
    return this.registry.isAssetAllowed(asset);
  }

  async isPolicyActive(agentId: string): Promise<boolean> {
    return this.registry.isPolicyActive(toAgentBytes32(agentId));
  }

  async authorizePayment(input: {
    paymentId: string;
    workspaceId: string;
    agentId: string;
    providerId: string;
    payTo: string;
    amountBaseUnits: bigint;
    policyHash: string;
    policyVersion: bigint;
    requestFingerprint: string;
    approvalRef: string;
    expiresAt: bigint;
    requiresApproval: boolean;
    approvers: string[];
    approverSignatures: string[];
  }): Promise<ChainWriteResult> {
    const paymentId = toPaymentBytes32(input.paymentId);
    const workspaceId = toWorkspaceBytes32(input.workspaceId);
    const agentId = toAgentBytes32(input.agentId);
    const providerId = toProviderBytes32(input.providerId);
    const policyHash = normalizePolicyHash(input.policyHash);
    const requestFingerprint = toHashBytes32(input.requestFingerprint);
    const hook = ethers.ZeroAddress;
    const hookDataHash = ethers.ZeroHash;
    const existing = await this.manager.getAuthorization(paymentId);
    if (Number(existing.status) !== 0) {
      const identical =
        Number(existing.status) === 1 &&
        String(existing.workspaceId).toLowerCase() ===
          workspaceId.toLowerCase() &&
        String(existing.agentId).toLowerCase() === agentId.toLowerCase() &&
        String(existing.providerId).toLowerCase() ===
          providerId.toLowerCase() &&
        existing.payTo.toLowerCase() === input.payTo.toLowerCase() &&
        existing.asset.toLowerCase() === this.settlementAsset.toLowerCase() &&
        BigInt(existing.amountBaseUnits) === input.amountBaseUnits &&
        String(existing.policyHash).toLowerCase() ===
          policyHash.toLowerCase() &&
        BigInt(existing.policyVersion) === input.policyVersion &&
        String(existing.requestFingerprint).toLowerCase() ===
          requestFingerprint.toLowerCase() &&
        existing.approvalRef.toLowerCase() ===
          input.approvalRef.toLowerCase() &&
        String(existing.hook).toLowerCase() === hook.toLowerCase() &&
        String(existing.hookDataHash).toLowerCase() ===
          hookDataHash.toLowerCase() &&
        BigInt(existing.expiresAt) === input.expiresAt;
      if (identical)
        return this.findAuthorizationRecordedResult(paymentId, input);
      throw new ChainRevertError(
        'PaymentManager: paymentId used or authorization fields changed',
        'AegoraPaymentManager',
        'authorizeWithApprovers',
      );
    }

    const params = [
      paymentId,
      workspaceId,
      agentId,
      providerId,
      input.payTo,
      this.settlementAsset,
      input.amountBaseUnits,
      policyHash,
      input.policyVersion,
      requestFingerprint,
      input.approvalRef,
      hook,
      hookDataHash,
      input.expiresAt,
      input.requiresApproval,
    ];
    return this.send(
      this.manager,
      'authorizer',
      'AegoraPaymentManager',
      'authorizeWithApprovers',
      [params, input.approvers, input.approverSignatures],
    );
  }

  private async findAuthorizationRecordedResult(
    paymentId: string,
    input: {
      workspaceId: string;
      agentId: string;
      providerId: string;
      payTo: string;
      amountBaseUnits: bigint;
      policyHash: string;
      policyVersion: bigint;
      requestFingerprint: string;
      approvalRef: string;
      expiresAt: bigint;
    },
  ): Promise<ChainWriteResult> {
    const workspaceId = toWorkspaceBytes32(input.workspaceId);
    const agentId = toAgentBytes32(input.agentId);
    const providerId = toProviderBytes32(input.providerId);
    const policyHash = normalizePolicyHash(input.policyHash);
    const requestFingerprint = toHashBytes32(input.requestFingerprint);
    return this.findEventResult(
      this.manager,
      'AuthorizationRecorded',
      'AegoraPaymentManager',
      [paymentId],
      (args) =>
        String(args.workspaceId).toLowerCase() === workspaceId.toLowerCase() &&
        String(args.agentId).toLowerCase() === agentId.toLowerCase() &&
        String(args.providerId).toLowerCase() === providerId.toLowerCase() &&
        String(args.payTo).toLowerCase() === input.payTo.toLowerCase() &&
        String(args.asset).toLowerCase() ===
          this.settlementAsset.toLowerCase() &&
        BigInt(args.amountBaseUnits) === input.amountBaseUnits &&
        String(args.policyHash).toLowerCase() === policyHash.toLowerCase() &&
        BigInt(args.policyVersion) === input.policyVersion &&
        String(args.requestFingerprint).toLowerCase() ===
          requestFingerprint.toLowerCase() &&
        String(args.approvalRef).toLowerCase() ===
          input.approvalRef.toLowerCase() &&
        String(args.hook).toLowerCase() === ethers.ZeroAddress.toLowerCase() &&
        String(args.hookDataHash).toLowerCase() ===
          ethers.ZeroHash.toLowerCase() &&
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
          String(args.asset).toLowerCase() ===
            this.settlementAsset.toLowerCase() &&
          String(args.payTo).toLowerCase() === payTo.toLowerCase() &&
          BigInt(args.amount) === amount &&
          String(args.hook).toLowerCase() === ethers.ZeroAddress.toLowerCase(),
      );
    }
    return this.send(
      this.vault,
      'settlement',
      'AegoraSpendVault',
      'executePayment',
      [
        id,
        toAgentBytes32(agentId),
        this.settlementAsset,
        payTo,
        amount,
        ethers.ZeroAddress,
        '0x',
      ],
    );
  }

  async getAuthorization(paymentId: string): Promise<AuthorizationView> {
    const auth = await this.manager.getAuthorization(
      toPaymentBytes32(paymentId),
    );
    return {
      status: Number(auth.status),
      workspaceId: auth.workspaceId,
      agentId: auth.agentId,
      providerId: auth.providerId,
      payTo: auth.payTo,
      asset: auth.asset,
      amountBaseUnits: BigInt(auth.amountBaseUnits),
      policyHash: auth.policyHash,
      policyVersion: BigInt(auth.policyVersion),
      requestFingerprint: auth.requestFingerprint,
      approvalRef: auth.approvalRef,
      hook: auth.hook,
      hookDataHash: auth.hookDataHash,
      expiresAt: BigInt(auth.expiresAt),
      chainId: BigInt(auth.chainId),
      approverCount: Number(auth.approverCount),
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
      this.settlementAsset,
      amount,
      ethers.ZeroAddress,
      ethers.ZeroHash,
    );
  }

  async getBlockTimestamp(): Promise<bigint> {
    const block = await this.provider.getBlock('latest');
    if (!block) {
      throw new ChainUncertainError('The node returned no latest block');
    }
    return BigInt(block.timestamp);
  }
  async getVaultBalance(
    agentId: string,
    asset = this.settlementAsset,
  ): Promise<bigint> {
    return BigInt(await this.vault.balanceOf(toAgentBytes32(agentId), asset));
  }

  async getSpentToday(
    agentId: string,
    asset = this.settlementAsset,
  ): Promise<bigint> {
    return BigInt(await this.vault.spentToday(toAgentBytes32(agentId), asset));
  }

  async getDailyLimit(
    agentId: string,
    asset = this.settlementAsset,
  ): Promise<bigint> {
    return BigInt(
      await this.vault.dailyLimitOf(toAgentBytes32(agentId), asset),
    );
  }

  async getAgentAssetLimit(
    agentId: string,
    asset: string,
  ): Promise<AgentAssetLimit> {
    const limit = await this.registry.getAgentAssetLimit(
      toAgentBytes32(agentId),
      asset,
    );
    return {
      hardLimitBaseUnits: BigInt(limit.hardLimitBaseUnits),
      autonomousLimitBaseUnits: BigInt(limit.autonomousLimitBaseUnits),
      configured: Boolean(limit.configured),
    };
  }

  async getWorkspaceApprovalThreshold(workspaceId: string): Promise<number> {
    return Number(
      await this.registry.getWorkspaceApprovalThreshold(
        toWorkspaceBytes32(workspaceId),
      ),
    );
  }

  async isWorkspaceApprover(
    workspaceId: string,
    signer: string,
  ): Promise<boolean> {
    return this.registry.isWorkspaceApprover(
      toWorkspaceBytes32(workspaceId),
      signer,
    );
  }

  async getPaymentApprovalDomain(): Promise<PaymentApprovalDomain> {
    const network = await this.provider.getNetwork();
    return {
      chainId: Number(network.chainId),
      verifyingContract: await this.manager.getAddress(),
    };
  }

  async isVaultAgentRevoked(agentId: string): Promise<boolean> {
    return this.vault.isAgentRevokedLocally(toAgentBytes32(agentId));
  }
}

function toHashBytes32(value: string): string {
  const trimmed = value.trim();
  if (/^(0x)?[0-9a-fA-F]{64}$/.test(trimmed)) {
    return `0x${trimmed.replace(/^0x/i, '').toLowerCase()}`;
  }
  return ethers.id(trimmed);
}
