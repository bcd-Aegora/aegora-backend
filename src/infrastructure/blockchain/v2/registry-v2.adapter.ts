import { Contract, ethers } from 'ethers';
import { ChainConfigError, ChainRevertError } from '../chain.errors';
import type { ChainWriteResult, ManagedEntityStatus } from '../chain.port';
import {
  normalizeBytes32Hash,
  toAgentBytes32,
  toProviderBytes32,
  toWorkspaceBytes32,
} from './v2-ids';
import type { ProtocolV2Writer } from './protocol-v2-writer';

const CONTRACT = 'AegoraRegistry';

import { MAX_WORKSPACE_APPROVERS } from '../../../modules/approvers/domain/approver-set';

/** On-chain `IAegoraRegistry.EntityStatus` values (`None` is 0 and is never a target state). */
const STATUS_CODE: Record<ManagedEntityStatus, number> = {
  ACTIVE: 1,
  PAUSED: 2,
  REVOKED: 3,
};

export type AssetLimit = {
  hardLimitBaseUnits: bigint;
  autonomousLimitBaseUnits: bigint;
  configured: boolean;
};

export type ProviderState = {
  workspaceId: string;
  status: number;
  payTo: string;
  metadataHash: string;
};

/**
 * Protocol V2 governance writes (`AegoraRegistry`). Every write reads current state first:
 * - already in the desired state → `alreadyDone` with the original event's tx hash (idempotent replay);
 * - conflicting state (e.g. same id, different identity) → `ChainRevertError` without sending;
 * - otherwise → one serialized transaction through `ProtocolV2Writer`.
 *
 * Workspace-scoped ids use `(workspaceId, providerId)` keys, and per-asset limits use `(agentId, asset)`.
 */
export class RegistryV2Adapter {
  constructor(
    private readonly registry: Contract,
    private readonly writer: ProtocolV2Writer,
  ) {}

  async registerAgent(input: {
    workspaceId: string;
    agentId: string;
    metadataHash: string;
  }): Promise<ChainWriteResult> {
    const workspaceId = toWorkspaceBytes32(input.workspaceId);
    const agentId = toAgentBytes32(input.agentId);
    const metadataHash = normalizeBytes32Hash(
      input.metadataHash,
      'metadataHash',
    );
    const agent = await this.registry.getAgent(agentId);
    if (Number(agent.status) !== 0) {
      const identical =
        String(agent.workspaceId).toLowerCase() === workspaceId &&
        String(agent.metadataHash).toLowerCase() === metadataHash;
      if (!identical) {
        throw new ChainRevertError(
          'Registry: agent exists with a different identity',
          CONTRACT,
          'registerAgent',
        );
      }
      return this.writer.findEvent(
        this.registry,
        'AgentRegistered',
        [agentId],
        (args) => String(args.metadataHash).toLowerCase() === metadataHash,
      );
    }
    return this.writer.send(this.registry, CONTRACT, 'registerAgent', [
      workspaceId,
      agentId,
      metadataHash,
    ]);
  }

  async setAgentStatus(input: {
    agentId: string;
    status: ManagedEntityStatus;
  }): Promise<ChainWriteResult> {
    const agentId = toAgentBytes32(input.agentId);
    const desired = STATUS_CODE[input.status];
    const agent = await this.registry.getAgent(agentId);
    if (Number(agent.status) === desired) {
      return this.writer.findEvent(
        this.registry,
        'AgentStatusChanged',
        [agentId],
        (args) => Number(args.to) === desired,
      );
    }
    return this.writer.send(this.registry, CONTRACT, 'setAgentStatus', [
      agentId,
      desired,
    ]);
  }

  async setAgentAssetLimits(input: {
    agentId: string;
    asset: string;
    hardLimit: bigint;
    autonomousLimit: bigint;
  }): Promise<ChainWriteResult> {
    const agentId = toAgentBytes32(input.agentId);
    const asset = ethers.getAddress(input.asset);
    const current = await this.getAgentAssetLimit({
      agentId: input.agentId,
      asset,
    });
    if (
      current.configured &&
      current.hardLimitBaseUnits === input.hardLimit &&
      current.autonomousLimitBaseUnits === input.autonomousLimit
    ) {
      // `asset` is an indexed address, so the topic is the zero-padded word, not the address string.
      return this.writer.findEvent(
        this.registry,
        'AgentAssetLimitsSet',
        [agentId, ethers.zeroPadValue(asset, 32)],
        (args) =>
          BigInt(args.hardLimitBaseUnits) === input.hardLimit &&
          BigInt(args.autonomousLimitBaseUnits) === input.autonomousLimit,
      );
    }
    return this.writer.send(this.registry, CONTRACT, 'setAgentAssetLimits', [
      agentId,
      asset,
      input.hardLimit,
      input.autonomousLimit,
    ]);
  }

  async getAgentAssetLimit(input: {
    agentId: string;
    asset: string;
  }): Promise<AssetLimit> {
    const limit = await this.registry.getAgentAssetLimit(
      toAgentBytes32(input.agentId),
      ethers.getAddress(input.asset),
    );
    return {
      hardLimitBaseUnits: BigInt(limit.hardLimitBaseUnits),
      autonomousLimitBaseUnits: BigInt(limit.autonomousLimitBaseUnits),
      configured: Boolean(limit.configured),
    };
  }

  async registerProvider(input: {
    workspaceId: string;
    providerId: string;
    payTo: string;
    metadataHash: string;
  }): Promise<ChainWriteResult> {
    const workspaceId = toWorkspaceBytes32(input.workspaceId);
    const providerId = toProviderBytes32(input.providerId);
    const payTo = ethers.getAddress(input.payTo);
    const metadataHash = normalizeBytes32Hash(
      input.metadataHash,
      'metadataHash',
    );
    const provider = await this.getProvider({
      workspaceId: input.workspaceId,
      providerId: input.providerId,
    });
    if (provider.status !== 0) {
      const identical =
        provider.payTo.toLowerCase() === payTo.toLowerCase() &&
        provider.metadataHash.toLowerCase() === metadataHash;
      if (!identical) {
        throw new ChainRevertError(
          'Registry: provider exists with different terms',
          CONTRACT,
          'registerProvider',
        );
      }
      return this.writer.findEvent(
        this.registry,
        'ProviderRegistered',
        [workspaceId, providerId],
        (args) =>
          String(args.payTo).toLowerCase() === payTo.toLowerCase() &&
          String(args.metadataHash).toLowerCase() === metadataHash,
      );
    }
    return this.writer.send(this.registry, CONTRACT, 'registerProvider', [
      workspaceId,
      providerId,
      payTo,
      metadataHash,
    ]);
  }

  async setProviderStatus(input: {
    workspaceId: string;
    providerId: string;
    status: ManagedEntityStatus;
  }): Promise<ChainWriteResult> {
    const workspaceId = toWorkspaceBytes32(input.workspaceId);
    const providerId = toProviderBytes32(input.providerId);
    const desired = STATUS_CODE[input.status];
    const provider = await this.getProvider({
      workspaceId: input.workspaceId,
      providerId: input.providerId,
    });
    if (provider.status === desired) {
      return this.writer.findEvent(
        this.registry,
        'ProviderStatusChanged',
        [workspaceId, providerId],
        (args) => Number(args.to) === desired,
      );
    }
    return this.writer.send(this.registry, CONTRACT, 'setProviderStatus', [
      workspaceId,
      providerId,
      desired,
    ]);
  }

  async setProviderPayTo(input: {
    workspaceId: string;
    providerId: string;
    payTo: string;
  }): Promise<ChainWriteResult> {
    const workspaceId = toWorkspaceBytes32(input.workspaceId);
    const providerId = toProviderBytes32(input.providerId);
    const payTo = ethers.getAddress(input.payTo);
    const provider = await this.getProvider({
      workspaceId: input.workspaceId,
      providerId: input.providerId,
    });
    if (provider.status === 0) {
      throw new ChainRevertError(
        'Registry: unknown provider',
        CONTRACT,
        'setProviderPayTo',
      );
    }
    if (provider.payTo.toLowerCase() === payTo.toLowerCase()) {
      return this.writer.findEvent(
        this.registry,
        'ProviderPayToUpdated',
        [workspaceId, providerId],
        (args) => String(args.newPayTo).toLowerCase() === payTo.toLowerCase(),
      );
    }
    return this.writer.send(this.registry, CONTRACT, 'setProviderPayTo', [
      workspaceId,
      providerId,
      payTo,
    ]);
  }

  async getProvider(input: {
    workspaceId: string;
    providerId: string;
  }): Promise<ProviderState> {
    const provider = await this.registry.getProvider(
      toWorkspaceBytes32(input.workspaceId),
      toProviderBytes32(input.providerId),
    );
    return {
      workspaceId: String(provider.workspaceId),
      status: Number(provider.status),
      payTo: String(provider.payTo),
      metadataHash: String(provider.metadataHash),
    };
  }

  async anchorPolicy(input: {
    agentId: string;
    policyHash: string;
    version: bigint;
    expiresAt: bigint;
  }): Promise<ChainWriteResult> {
    const agentId = toAgentBytes32(input.agentId);
    const policyHash = normalizeBytes32Hash(input.policyHash, 'policyHash');
    const policy = await this.registry.getPolicy(agentId);
    if (
      policy.exists &&
      !policy.revoked &&
      String(policy.policyHash).toLowerCase() === policyHash &&
      BigInt(policy.version) === input.version &&
      BigInt(policy.expiresAt) === input.expiresAt
    ) {
      return this.writer.findEvent(
        this.registry,
        'PolicyAnchored',
        [agentId],
        (args) =>
          String(args.policyHash).toLowerCase() === policyHash &&
          BigInt(args.version) === input.version,
      );
    }
    return this.writer.send(this.registry, CONTRACT, 'anchorPolicy', [
      agentId,
      policyHash,
      input.version,
      input.expiresAt,
    ]);
  }

  async setPolicyExpiry(input: {
    agentId: string;
    expiresAt: bigint;
  }): Promise<ChainWriteResult> {
    const agentId = toAgentBytes32(input.agentId);
    const policy = await this.registry.getPolicy(agentId);
    if (
      policy.exists &&
      !policy.revoked &&
      BigInt(policy.expiresAt) === input.expiresAt
    ) {
      return this.writer.findEvent(
        this.registry,
        'PolicyExpiryChanged',
        [agentId],
        (args) => BigInt(args.expiresAt) === input.expiresAt,
      );
    }
    return this.writer.send(this.registry, CONTRACT, 'setPolicyExpiry', [
      agentId,
      input.expiresAt,
    ]);
  }

  async revokePolicy(input: { agentId: string }): Promise<ChainWriteResult> {
    const agentId = toAgentBytes32(input.agentId);
    const policy = await this.registry.getPolicy(agentId);
    if (policy.exists && policy.revoked) {
      return this.writer.findEvent(
        this.registry,
        'PolicyRevoked',
        [agentId],
        () => true,
      );
    }
    return this.writer.send(this.registry, CONTRACT, 'revokePolicy', [agentId]);
  }

  async isPolicyActive(input: { agentId: string }): Promise<boolean> {
    return Boolean(
      await this.registry.isPolicyActive(toAgentBytes32(input.agentId)),
    );
  }

  /**
   * Workspace approver registration (`REGISTRAR_ROLE`). Approver signatures for REVIEW payments
   * are only accepted from addresses that are active here.
   */
  async setWorkspaceApprover(input: {
    workspaceId: string;
    approver: string;
    active: boolean;
  }): Promise<ChainWriteResult> {
    const workspaceId = toWorkspaceBytes32(input.workspaceId);
    const approver = ethers.getAddress(input.approver);
    const current = Boolean(
      await this.registry.isWorkspaceApprover(workspaceId, approver),
    );
    if (current === input.active) {
      // `approver` is indexed, so the topic is the zero-padded word.
      return this.writer.findEvent(
        this.registry,
        'WorkspaceApproverSet',
        [workspaceId, ethers.zeroPadValue(approver, 32)],
        (args) => Boolean(args.active) === input.active,
      );
    }
    return this.writer.send(this.registry, CONTRACT, 'setWorkspaceApprover', [
      workspaceId,
      approver,
      input.active,
    ]);
  }

  /** Approval threshold (`REGISTRAR_ROLE`). The contract rejects 0, so 1..16 is the usable range. */
  async setWorkspaceApprovalThreshold(input: {
    workspaceId: string;
    threshold: number;
  }): Promise<ChainWriteResult> {
    const workspaceId = toWorkspaceBytes32(input.workspaceId);
    if (
      !Number.isInteger(input.threshold) ||
      input.threshold < 1 ||
      input.threshold > MAX_WORKSPACE_APPROVERS
    ) {
      throw new ChainConfigError(
        `threshold must be an integer from 1 to ${MAX_WORKSPACE_APPROVERS}`,
      );
    }
    const current = Number(
      await this.registry.getWorkspaceApprovalThreshold(workspaceId),
    );
    if (current === input.threshold) {
      return this.writer.findEvent(
        this.registry,
        'WorkspaceApprovalThresholdSet',
        [workspaceId],
        (args) => Number(args.threshold) === input.threshold,
      );
    }
    return this.writer.send(
      this.registry,
      CONTRACT,
      'setWorkspaceApprovalThreshold',
      [workspaceId, input.threshold],
    );
  }

  /**
   * Asset allowlist (`DEFAULT_ADMIN_ROLE`). Every settlement re-checks this, so an unlisted asset
   * fails closed even when an agent limit exists.
   */
  async setAssetAllowed(input: {
    asset: string;
    allowed: boolean;
  }): Promise<ChainWriteResult> {
    const asset = ethers.getAddress(input.asset);
    const current = Boolean(await this.registry.isAssetAllowed(asset));
    if (current === input.allowed) {
      return this.writer.findEvent(
        this.registry,
        'AssetAllowlistUpdated',
        [ethers.zeroPadValue(asset, 32)],
        (args) => Boolean(args.allowed) === input.allowed,
      );
    }
    return this.writer.send(this.registry, CONTRACT, 'setAssetAllowed', [
      asset,
      input.allowed,
    ]);
  }

  /** Hook allowlist (`DEFAULT_ADMIN_ROLE`). Escrow hooks stay off until an explicit allow. */
  async setHookAllowed(input: {
    hook: string;
    allowed: boolean;
  }): Promise<ChainWriteResult> {
    const hook = ethers.getAddress(input.hook);
    const current = Boolean(await this.registry.isHookAllowed(hook));
    if (current === input.allowed) {
      return this.writer.findEvent(
        this.registry,
        'HookAllowlistUpdated',
        [ethers.zeroPadValue(hook, 32)],
        (args) => Boolean(args.allowed) === input.allowed,
      );
    }
    return this.writer.send(this.registry, CONTRACT, 'setHookAllowed', [
      hook,
      input.allowed,
    ]);
  }

  async isAssetAllowed(input: { asset: string }): Promise<boolean> {
    return Boolean(
      await this.registry.isAssetAllowed(ethers.getAddress(input.asset)),
    );
  }

  async isWorkspaceApprover(input: {
    workspaceId: string;
    approver: string;
  }): Promise<boolean> {
    return Boolean(
      await this.registry.isWorkspaceApprover(
        toWorkspaceBytes32(input.workspaceId),
        ethers.getAddress(input.approver),
      ),
    );
  }
}
