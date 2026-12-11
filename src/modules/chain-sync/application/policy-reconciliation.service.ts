import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { isAddress } from 'ethers';
import {
  CHAIN_PORT,
  type AgentAssetLimit,
  type ChainIdentity,
  type ChainPort,
  type PolicyAnchorView,
} from '../../../infrastructure/blockchain/chain.port';
import {
  ChainConfigError,
  ChainDisabledError,
  ChainRevertError,
  ChainUncertainError,
} from '../../../infrastructure/blockchain/chain.errors';
import type { PolicyRecord } from '../../policies/domain/policy';
import {
  POLICY_SNAPSHOT_READER,
  type PolicySnapshot,
  type PolicySnapshotReader,
} from '../ports/policy-snapshot.reader';
import {
  POLICY_RECONCILIATION_STORE,
  type PolicyReconciliationStore,
} from '../ports/policy-reconciliation.store';
import {
  REGISTRY_WRITE_LOCK,
  type RegistryWriteLock,
} from '../ports/registry-write-lock';

const UINT256_MAX = (1n << 256n) - 1n;

export type ReconciliationDisposition = 'READY' | 'ALREADY_MATCHED' | 'BLOCKED';

export type PolicyReconciliationPreview = {
  agentId: string;
  policyId: string;
  policyVersion: number;
  policyHash: string;
  chainId: number | null;
  registryAddress: string | null;
  asset: string | null;
  expectedHardLimitBaseUnits: string;
  expectedAutonomousLimitBaseUnits: string;
  currentLimitsConfigured: boolean | null;
  currentHardLimitBaseUnits: string | null;
  currentAutonomousLimitBaseUnits: string | null;
  anchorExists: boolean | null;
  anchorVersion: string | null;
  anchorPolicyHash: string | null;
  anchorRevoked: boolean | null;
  disposition: ReconciliationDisposition;
  reason: string | null;
};

export type PolicyReconciliationResult = {
  id: string;
  agentId: string;
  policyId: string;
  policyVersion: number;
  chainId: number | null;
  registryAddress: string | null;
  asset: string | null;
  expectedHardLimitBaseUnits: string;
  expectedAutonomousLimitBaseUnits: string;
  currentLimitsConfigured: boolean | null;
  currentHardLimitBaseUnits: string | null;
  currentAutonomousLimitBaseUnits: string | null;
  status: 'PENDING' | 'SUCCEEDED' | 'FAILED' | 'BLOCKED' | 'UNCERTAIN';
  limitsTxHash: string | null;
  limitsTransactionStatus:
    | 'NOT_STARTED'
    | 'NOT_REQUIRED'
    | 'PENDING'
    | 'CONFIRMED'
    | 'FAILED'
    | 'UNCERTAIN';
  verificationStatus: 'NOT_RUN' | 'VERIFIED' | 'FAILED';
  verifiedAt: string | null;
  errorDetails: string | null;
};

export type PolicyReconciliationConfirmation = {
  policyId: string;
  policyVersion: number;
  policyHash: string;
};

type ChainRead = {
  identity: ChainIdentity | null;
  asset: string | null;
  anchor: PolicyAnchorView | null;
  limits: AgentAssetLimit | null;
  preview: PolicyReconciliationPreview;
};

@Injectable()
export class PolicyReconciliationService {
  constructor(
    @Inject(POLICY_RECONCILIATION_STORE)
    private readonly records: PolicyReconciliationStore,
    @Inject(CHAIN_PORT) private readonly chain: ChainPort,
    @Inject(POLICY_SNAPSHOT_READER)
    private readonly policies: PolicySnapshotReader,
    @Inject(REGISTRY_WRITE_LOCK)
    private readonly registryWriteLock: RegistryWriteLock,
    private readonly config: ConfigService,
  ) {}

  async preview(policy: PolicyRecord): Promise<PolicyReconciliationPreview> {
    try {
      return (await this.inspect(policy)).preview;
    } catch (error) {
      if (
        error instanceof ChainConfigError ||
        error instanceof ChainDisabledError
      ) {
        return blockedPreview(policy, error.message);
      }
      throw error;
    }
  }

  async reconcile(
    policy: PolicyRecord,
    requestedBySubject: string,
    confirmation: PolicyReconciliationConfirmation,
  ): Promise<PolicyReconciliationResult> {
    return this.registryWriteLock.runExclusive(policy.agentId, () =>
      this.reconcileExclusive(policy, requestedBySubject, confirmation),
    );
  }

  private async reconcileExclusive(
    policy: PolicyRecord,
    requestedBySubject: string,
    confirmation: PolicyReconciliationConfirmation,
  ): Promise<PolicyReconciliationResult> {
    const row = await this.records.create({
      workspaceId: policy.workspaceId,
      agentId: policy.agentId,
      policyId: policy.id,
      policyVersion: policy.version,
      policyHash: policy.policyHash,
      requestedBySubject,
      expectedHardLimitBaseUnits: policy.rules.perTransactionMaxBaseUnits,
      expectedAutonomousLimitBaseUnits: policy.rules.approvalThresholdBaseUnits,
    });

    if (!matchesConfirmation(policy, confirmation)) {
      return this.finishBlocked(
        row.id,
        'The active policy changed after the reconciliation preview. Reload and review the current policy.',
      );
    }

    try {
      const activePolicy = await this.policies.getActiveForAgent(
        policy.agentId,
      );
      if (!activePolicy || !matchesActiveSnapshot(policy, activePolicy)) {
        return this.finishBlocked(
          row.id,
          'The active policy changed after the reconciliation preview. Reload and review the current policy.',
        );
      }
    } catch (error) {
      return this.finishFailure(row.id, error, null, 'NOT_STARTED');
    }

    let inspected: ChainRead;
    try {
      inspected = await this.inspect(policy);
    } catch (error) {
      if (
        error instanceof ChainConfigError ||
        error instanceof ChainDisabledError
      ) {
        return this.finishBlocked(row.id, error.message);
      }
      return this.finishFailure(row.id, error, null, 'NOT_STARTED');
    }
    await this.saveRead(row.id, inspected);

    if (inspected.preview.disposition === 'BLOCKED') {
      return this.finishBlocked(
        row.id,
        inspected.preview.reason ??
          'The Registry state does not match the active policy.',
      );
    }

    if (inspected.preview.disposition === 'ALREADY_MATCHED') {
      const saved = await this.records.update(row.id, {
        status: 'SUCCEEDED',
        limitsTransactionStatus: 'NOT_REQUIRED',
        verificationStatus: 'VERIFIED',
        verifiedAt: new Date(),
        errorDetails: null,
      });
      return toResult(saved);
    }

    let transactionStatus: PolicyReconciliationResult['limitsTransactionStatus'] =
      'NOT_STARTED';
    let limitsTxHash: string | null = null;

    try {
      const latest = await this.inspect(policy);
      if (latest.preview.disposition === 'BLOCKED') {
        return this.finishBlocked(
          row.id,
          latest.preview.reason ??
            'The Registry policy anchor changed before the limits write.',
        );
      }
      await this.saveRead(row.id, latest);
      if (latest.preview.disposition === 'ALREADY_MATCHED') {
        const saved = await this.records.update(row.id, {
          status: 'SUCCEEDED',
          limitsTransactionStatus: 'NOT_REQUIRED',
          verificationStatus: 'VERIFIED',
          verifiedAt: new Date(),
          errorDetails: null,
        });
        return toResult(saved);
      }

      const activePolicyBeforeWrite = await this.policies.getActiveForAgent(
        policy.agentId,
      );
      if (
        !activePolicyBeforeWrite ||
        !matchesActiveSnapshot(policy, activePolicyBeforeWrite)
      ) {
        return this.finishBlocked(
          row.id,
          'The active policy changed before the limits write. No Registry write was submitted.',
        );
      }

      if (!latest.asset) {
        return this.finishBlocked(
          row.id,
          'The settlement asset could not be verified. No Registry write was submitted.',
        );
      }

      await this.records.update(row.id, {
        status: 'PENDING',
        limitsTransactionStatus: 'PENDING',
      });
      transactionStatus = 'PENDING';
      const write = await this.chain.setAgentAssetLimits(
        policy.agentId,
        latest.asset,
        BigInt(policy.rules.perTransactionMaxBaseUnits),
        BigInt(policy.rules.approvalThresholdBaseUnits),
      );
      transactionStatus = write.alreadyDone
        ? 'NOT_REQUIRED'
        : write.txHash
          ? 'CONFIRMED'
          : 'UNCERTAIN';
      limitsTxHash = write.alreadyDone ? null : write.txHash;
      await this.records.update(row.id, {
        limitsTxHash,
        limitsTransactionStatus: transactionStatus,
      });

      const verified = await this.chain.getAgentAssetLimit(
        policy.agentId,
        latest.asset,
      );
      if (
        !verified.configured ||
        verified.hardLimitBaseUnits !==
          BigInt(policy.rules.perTransactionMaxBaseUnits) ||
        verified.autonomousLimitBaseUnits !==
          BigInt(policy.rules.approvalThresholdBaseUnits)
      ) {
        const saved = await this.records.update(row.id, {
          status: 'FAILED',
          currentLimitsConfigured: verified.configured,
          currentHardLimitBaseUnits: verified.hardLimitBaseUnits.toString(),
          currentAutonomousLimitBaseUnits:
            verified.autonomousLimitBaseUnits.toString(),
          verificationStatus: 'FAILED',
          errorDetails:
            'The Registry returned limits that do not exactly match the active policy after the write.',
        });
        return toResult(saved);
      }

      const verifiedAt = new Date();
      const saved = await this.records.update(row.id, {
        status: transactionStatus === 'UNCERTAIN' ? 'UNCERTAIN' : 'SUCCEEDED',
        currentLimitsConfigured: true,
        currentHardLimitBaseUnits: verified.hardLimitBaseUnits.toString(),
        currentAutonomousLimitBaseUnits:
          verified.autonomousLimitBaseUnits.toString(),
        verificationStatus: 'VERIFIED',
        verifiedAt,
        errorDetails:
          transactionStatus === 'UNCERTAIN'
            ? 'Registry limits match, but the chain adapter did not return a transaction hash.'
            : null,
      });
      return toResult(saved);
    } catch (error) {
      if (error instanceof ChainUncertainError) {
        transactionStatus = 'UNCERTAIN';
        limitsTxHash = error.txHash ?? limitsTxHash;
      } else if (error instanceof ChainRevertError) {
        transactionStatus = 'FAILED';
      }
      return this.finishFailure(row.id, error, limitsTxHash, transactionStatus);
    }
  }

  private async inspect(policy: PolicyRecord): Promise<ChainRead> {
    const limits = parsePolicyLimits(policy);
    if (!limits.ok) {
      return blockedRead(policy, limits.reason);
    }

    const [identity, target] = await Promise.all([
      this.chain.getRegistryIdentity(),
      this.chain.getSettlementTarget(),
    ]);
    const configuredChainId = Number(this.config.get<string>('CHAIN_ID'));
    if (
      !Number.isSafeInteger(configuredChainId) ||
      configuredChainId <= 0 ||
      identity.chainId !== configuredChainId ||
      identity.configuredChainId !== configuredChainId ||
      target.chainId !== configuredChainId
    ) {
      return blockedRead(
        policy,
        'The RPC, configured chain ID, deployment manifest, and settlement target do not agree.',
        { identity, asset: target.asset },
      );
    }
    if (
      !isAddress(identity.registryAddress) ||
      !isAddress(identity.configuredRegistryAddress) ||
      identity.registryAddress.toLowerCase() !==
        identity.configuredRegistryAddress.toLowerCase()
    ) {
      return blockedRead(
        policy,
        'The connected Registry address does not match the configured deployment manifest.',
        { identity, asset: target.asset },
      );
    }
    if (
      !isAddress(target.asset) ||
      !(await this.chain.isAssetAllowed(target.asset))
    ) {
      return blockedRead(
        policy,
        'The configured settlement asset is invalid or is not allowlisted in the Registry.',
        { identity, asset: target.asset },
      );
    }

    const [anchor, current, blockTimestamp] = await Promise.all([
      this.chain.getPolicyAnchor(policy.agentId),
      this.chain.getAgentAssetLimit(policy.agentId, target.asset),
      this.chain.getBlockTimestamp(),
    ]);
    const expectedExpiry = policy.expiresAt
      ? BigInt(Math.floor(policy.expiresAt.getTime() / 1000))
      : 0n;
    const activeFrom = policy.activeFrom
      ? BigInt(Math.floor(policy.activeFrom.getTime() / 1000))
      : 0n;
    const anchorMatches =
      anchor.exists &&
      !anchor.revoked &&
      anchor.version === BigInt(policy.version) &&
      sameHash(anchor.policyHash, policy.policyHash) &&
      anchor.expiresAt === expectedExpiry;
    const limitsMatch =
      current.configured &&
      current.hardLimitBaseUnits === limits.hard &&
      current.autonomousLimitBaseUnits === limits.autonomous;
    let reason: string | null = null;
    if (!anchor.exists) {
      reason = 'No on-chain policy anchor exists for this Agent.';
    } else if (anchor.revoked) {
      reason = 'The on-chain policy anchor is revoked.';
    } else if (anchor.version !== BigInt(policy.version)) {
      reason = `On-chain policy version ${anchor.version.toString()} does not match active Backend policy version ${policy.version}.`;
    } else if (!sameHash(anchor.policyHash, policy.policyHash)) {
      reason =
        'The on-chain policy hash does not match the active Backend policy.';
    } else if (anchor.expiresAt !== expectedExpiry) {
      reason =
        'The on-chain policy expiry does not match the active Backend policy.';
    } else if (expectedExpiry !== 0n && expectedExpiry <= blockTimestamp) {
      reason =
        'The active Backend policy has expired and cannot be reconciled.';
    } else if (activeFrom !== 0n && activeFrom > blockTimestamp) {
      reason = 'The active Backend policy is not active yet.';
    }
    const anchorBlocked = !anchorMatches;
    if (!reason && anchorBlocked) {
      reason =
        'The on-chain policy anchor does not match the active Backend policy.';
    }

    return {
      identity,
      asset: target.asset,
      anchor,
      limits: current,
      preview: {
        agentId: policy.agentId,
        policyId: policy.id,
        policyVersion: policy.version,
        policyHash: policy.policyHash,
        chainId: identity.chainId,
        registryAddress: identity.registryAddress,
        asset: target.asset,
        expectedHardLimitBaseUnits: limits.hard.toString(),
        expectedAutonomousLimitBaseUnits: limits.autonomous.toString(),
        currentLimitsConfigured: current.configured,
        currentHardLimitBaseUnits: current.hardLimitBaseUnits.toString(),
        currentAutonomousLimitBaseUnits:
          current.autonomousLimitBaseUnits.toString(),
        anchorExists: anchor.exists,
        anchorVersion: anchor.version.toString(),
        anchorPolicyHash: anchor.policyHash,
        anchorRevoked: anchor.revoked,
        disposition:
          reason || anchorBlocked
            ? 'BLOCKED'
            : limitsMatch
              ? 'ALREADY_MATCHED'
              : 'READY',
        reason,
      },
    };
  }

  private async saveRead(id: string, read: ChainRead): Promise<void> {
    await this.records.update(id, {
      ...(read.identity
        ? {
            chainId: read.identity.chainId,
            registryAddress: read.identity.registryAddress,
          }
        : {}),
      ...(read.asset ? { asset: read.asset } : {}),
      ...(read.anchor
        ? {
            anchorExists: read.anchor.exists,
            anchorVersion: read.anchor.version.toString(),
            anchorPolicyHash: read.anchor.policyHash,
            anchorRevoked: read.anchor.revoked,
          }
        : {}),
      ...(read.limits
        ? {
            currentLimitsConfigured: read.limits.configured,
            currentHardLimitBaseUnits:
              read.limits.hardLimitBaseUnits.toString(),
            currentAutonomousLimitBaseUnits:
              read.limits.autonomousLimitBaseUnits.toString(),
          }
        : {}),
    });
  }

  private async finishBlocked(
    id: string,
    reason: string,
  ): Promise<PolicyReconciliationResult> {
    const saved = await this.records.update(id, {
      status: 'BLOCKED',
      limitsTransactionStatus: 'NOT_STARTED',
      verificationStatus: 'NOT_RUN',
      errorDetails: reason.slice(0, 2000),
    });
    return toResult(saved);
  }

  private async finishFailure(
    id: string,
    error: unknown,
    limitsTxHash: string | null,
    transactionStatus:
      | 'NOT_STARTED'
      | 'PENDING'
      | 'CONFIRMED'
      | 'NOT_REQUIRED'
      | 'FAILED'
      | 'UNCERTAIN',
  ): Promise<PolicyReconciliationResult> {
    const uncertain = transactionStatus === 'UNCERTAIN';
    const saved = await this.records.update(id, {
      status: uncertain ? 'UNCERTAIN' : 'FAILED',
      limitsTxHash,
      limitsTransactionStatus: transactionStatus,
      verificationStatus:
        transactionStatus === 'CONFIRMED' ? 'FAILED' : 'NOT_RUN',
      errorDetails: errorMessage(error).slice(0, 2000),
    });
    return toResult(saved);
  }
}

function blockedPreview(
  policy: PolicyRecord,
  reason: string,
): PolicyReconciliationPreview {
  const parsed = parsePolicyLimits(policy);
  return {
    agentId: policy.agentId,
    policyId: policy.id,
    policyVersion: policy.version,
    policyHash: policy.policyHash,
    chainId: null,
    registryAddress: null,
    asset: null,
    expectedHardLimitBaseUnits: parsed.ok
      ? parsed.hard.toString()
      : policy.rules.perTransactionMaxBaseUnits,
    expectedAutonomousLimitBaseUnits: parsed.ok
      ? parsed.autonomous.toString()
      : policy.rules.approvalThresholdBaseUnits,
    currentLimitsConfigured: null,
    currentHardLimitBaseUnits: null,
    currentAutonomousLimitBaseUnits: null,
    anchorExists: null,
    anchorVersion: null,
    anchorPolicyHash: null,
    anchorRevoked: null,
    disposition: 'BLOCKED',
    reason,
  };
}

function blockedRead(
  policy: PolicyRecord,
  reason: string,
  details?: { identity: ChainIdentity; asset: string },
): ChainRead {
  const preview = blockedPreview(policy, reason);
  if (details) {
    preview.chainId = details.identity.chainId;
    preview.registryAddress = details.identity.registryAddress;
    preview.asset = details.asset;
  }
  return {
    identity: details?.identity ?? null,
    asset: details?.asset ?? null,
    anchor: null,
    limits: null,
    preview,
  };
}

function parsePolicyLimits(
  policy: PolicyRecord,
):
  | { ok: true; hard: bigint; autonomous: bigint }
  | { ok: false; reason: string } {
  const hardText = policy.rules.perTransactionMaxBaseUnits;
  const autonomousText = policy.rules.approvalThresholdBaseUnits;
  if (!/^\d+$/.test(hardText) || !/^\d+$/.test(autonomousText)) {
    return {
      ok: false,
      reason: 'Active policy limits are not valid integers.',
    };
  }
  const hard = BigInt(hardText);
  const autonomous = BigInt(autonomousText);
  if (hard > UINT256_MAX || autonomous > hard || autonomous > UINT256_MAX) {
    return {
      ok: false,
      reason: 'Active policy limits are outside supported Registry bounds.',
    };
  }
  return { ok: true, hard, autonomous };
}

function matchesConfirmation(
  policy: PolicyRecord,
  confirmation: PolicyReconciliationConfirmation,
): boolean {
  return (
    confirmation.policyId === policy.id &&
    confirmation.policyVersion === policy.version &&
    sameHash(confirmation.policyHash, policy.policyHash)
  );
}

function matchesActiveSnapshot(
  policy: PolicyRecord,
  snapshot: PolicySnapshot,
): boolean {
  return (
    snapshot.id === policy.id &&
    snapshot.agentId === policy.agentId &&
    snapshot.workspaceId === policy.workspaceId &&
    snapshot.version === policy.version &&
    sameHash(snapshot.policyHash, policy.policyHash) &&
    snapshot.perTransactionMaxBaseUnits ===
      policy.rules.perTransactionMaxBaseUnits &&
    snapshot.approvalThresholdBaseUnits ===
      policy.rules.approvalThresholdBaseUnits &&
    snapshot.expiresAt?.getTime() === policy.expiresAt?.getTime()
  );
}

function sameHash(left: string, right: string): boolean {
  return (
    left.replace(/^0x/i, '').toLowerCase() ===
    right.replace(/^0x/i, '').toLowerCase()
  );
}

function errorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : 'Unknown reconciliation failure';
}

function toResult(row: {
  id: string;
  agentId: string;
  policyId: string;
  policyVersion: number;
  chainId: number | null;
  registryAddress: string | null;
  asset: string | null;
  expectedHardLimitBaseUnits: string;
  expectedAutonomousLimitBaseUnits: string;
  currentLimitsConfigured: boolean | null;
  currentHardLimitBaseUnits: string | null;
  currentAutonomousLimitBaseUnits: string | null;
  status: PolicyReconciliationResult['status'];
  limitsTxHash: string | null;
  limitsTransactionStatus: PolicyReconciliationResult['limitsTransactionStatus'];
  verificationStatus: PolicyReconciliationResult['verificationStatus'];
  verifiedAt: Date | null;
  errorDetails: string | null;
}): PolicyReconciliationResult {
  return {
    id: row.id,
    agentId: row.agentId,
    policyId: row.policyId,
    policyVersion: row.policyVersion,
    chainId: row.chainId,
    registryAddress: row.registryAddress,
    asset: row.asset,
    expectedHardLimitBaseUnits: row.expectedHardLimitBaseUnits,
    expectedAutonomousLimitBaseUnits: row.expectedAutonomousLimitBaseUnits,
    currentLimitsConfigured: row.currentLimitsConfigured,
    currentHardLimitBaseUnits: row.currentHardLimitBaseUnits,
    currentAutonomousLimitBaseUnits: row.currentAutonomousLimitBaseUnits,
    status: row.status,
    limitsTxHash: row.limitsTxHash,
    limitsTransactionStatus: row.limitsTransactionStatus,
    verificationStatus: row.verificationStatus,
    verifiedAt: row.verifiedAt?.toISOString() ?? null,
    errorDetails: row.errorDetails,
  };
}
