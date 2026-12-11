import { ChainRevertError } from '../../../infrastructure/blockchain/chain.errors';
import type {
  ChainWriteResult,
  ManagedEntityStatus,
} from '../../../infrastructure/blockchain/chain.port';
import type {
  RegistryV2AssetLimit,
  RegistryV2Writer,
} from '../ports/registry-v2-writer.port';

type Call = { method: string; input: Record<string, unknown> };

/**
 * Test double for the V2 Registry: keeps state, is idempotent like the real
 * adapter, and refuses what the contract refuses (unknown agent, disallowed
 * asset, autonomous above hard) with the contract's error names. Records every write.
 */
export class InMemoryRegistryV2Writer implements RegistryV2Writer {
  readonly calls: Call[] = [];
  readonly agents = new Map<
    string,
    { workspaceId: string; status: ManagedEntityStatus }
  >();
  readonly policies = new Map<
    string,
    { policyHash: string; version: bigint; expiresAt: bigint }
  >();
  readonly limits = new Map<string, RegistryV2AssetLimit>();
  readonly providers = new Map<
    string,
    { payTo: string; status: ManagedEntityStatus }
  >();
  readonly allowedAssets = new Set<string>();
  private tx = 0;

  allowAsset(address: string): void {
    this.allowedAssets.add(address.toLowerCase());
  }

  writes(): string[] {
    return this.calls.map((call) => call.method);
  }

  async registerAgent(input: {
    workspaceId: string;
    agentId: string;
    metadataHash: string;
  }) {
    if (this.agents.has(input.agentId)) return this.done();
    this.agents.set(input.agentId, {
      workspaceId: input.workspaceId,
      status: 'ACTIVE',
    });
    return this.write('registerAgent', input);
  }

  async setAgentStatus(input: {
    agentId: string;
    status: ManagedEntityStatus;
  }) {
    const agent = this.agent(input.agentId);
    if (agent.status === input.status) return this.done();
    if (agent.status === 'REVOKED')
      throw revert('AgentRevokedTerminal(bytes32)');
    agent.status = input.status;
    return this.write('setAgentStatus', input);
  }

  async anchorPolicy(input: {
    agentId: string;
    policyHash: string;
    version: bigint;
    expiresAt: bigint;
  }) {
    this.agent(input.agentId);
    const current = this.policies.get(input.agentId);
    if (
      current &&
      current.policyHash === input.policyHash &&
      current.version === input.version &&
      current.expiresAt === input.expiresAt
    ) {
      return this.done();
    }
    if (current && input.version <= current.version) {
      throw revert('PolicyVersionNotIncreasing(uint64,uint64)');
    }
    this.policies.set(input.agentId, { ...input });
    return this.write('anchorPolicy', input);
  }

  async setAgentAssetLimits(input: {
    agentId: string;
    asset: string;
    hardLimit: bigint;
    autonomousLimit: bigint;
  }) {
    this.agent(input.agentId);
    if (!this.allowedAssets.has(input.asset.toLowerCase()))
      throw revert('AssetNotAllowed(address)');
    if (input.autonomousLimit > input.hardLimit)
      throw revert('AutonomousAboveHardLimit(uint256,uint256)');
    const key = limitKey(input.agentId, input.asset);
    const current = this.limits.get(key);
    if (
      current?.configured &&
      current.hardLimitBaseUnits === input.hardLimit &&
      current.autonomousLimitBaseUnits === input.autonomousLimit
    ) {
      return this.done();
    }
    this.limits.set(key, {
      hardLimitBaseUnits: input.hardLimit,
      autonomousLimitBaseUnits: input.autonomousLimit,
      configured: true,
    });
    return this.write('setAgentAssetLimits', input);
  }

  async getAgentAssetLimit(input: { agentId: string; asset: string }) {
    return (
      this.limits.get(limitKey(input.agentId, input.asset)) ?? {
        hardLimitBaseUnits: 0n,
        autonomousLimitBaseUnits: 0n,
        configured: false,
      }
    );
  }

  async isAssetAllowed(input: { asset: string }) {
    return this.allowedAssets.has(input.asset.toLowerCase());
  }

  async registerProvider(input: {
    workspaceId: string;
    providerId: string;
    payTo: string;
    metadataHash: string;
  }) {
    const key = `${input.workspaceId}:${input.providerId}`;
    if (this.providers.has(key)) return this.done();
    this.providers.set(key, { payTo: input.payTo, status: 'ACTIVE' });
    return this.write('registerProvider', input);
  }

  async setProviderStatus(input: {
    workspaceId: string;
    providerId: string;
    status: ManagedEntityStatus;
  }) {
    const provider = this.providers.get(
      `${input.workspaceId}:${input.providerId}`,
    );
    if (!provider) throw revert('UnknownProvider(bytes32)');
    if (provider.status === input.status) return this.done();
    provider.status = input.status;
    return this.write('setProviderStatus', input);
  }

  private readonly approvers = new Map<string, boolean>();
  private readonly approvalThresholds = new Map<string, number>();

  async setWorkspaceApprover(input: {
    workspaceId: string;
    approver: string;
    active: boolean;
  }) {
    const key = `${input.workspaceId}:${input.approver.toLowerCase()}`;
    const current = this.approvers.get(key) ?? false;
    if (current === input.active) return this.done();
    this.approvers.set(key, input.active);
    return this.write('setWorkspaceApprover', input);
  }

  async setWorkspaceApprovalThreshold(input: {
    workspaceId: string;
    threshold: number;
  }) {
    const current = this.approvalThresholds.get(input.workspaceId) ?? 0;
    if (current === input.threshold) return this.done();
    this.approvalThresholds.set(input.workspaceId, input.threshold);
    return this.write('setWorkspaceApprovalThreshold', input);
  }

  private agent(agentId: string) {
    const agent = this.agents.get(agentId);
    if (!agent) throw revert('UnknownAgent(bytes32)');
    return agent;
  }

  private write(
    method: string,
    input: Record<string, unknown>,
  ): ChainWriteResult {
    this.calls.push({ method, input });
    this.tx += 1;
    return {
      txHash: `0x${this.tx.toString(16).padStart(64, '0')}`,
      blockNumber: this.tx,
      alreadyDone: false,
    };
  }

  private done(): ChainWriteResult {
    return { txHash: null, blockNumber: 0, alreadyDone: true };
  }
}

function limitKey(agentId: string, asset: string): string {
  return `${agentId}:${asset.toLowerCase()}`;
}

function revert(reason: string): ChainRevertError {
  return new ChainRevertError(reason, 'AegoraRegistry', 'write');
}
