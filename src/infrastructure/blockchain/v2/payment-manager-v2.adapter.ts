import { Contract, ethers } from 'ethers';
import { ChainConfigError, ChainRevertError } from '../chain.errors';
import type { ChainWriteResult } from '../chain.port';
import {
  paymentApprovalDigest,
  paymentApprovalDomain,
  type PaymentApprovalMessage,
} from './payment-approval-typed-data';
import type { ProtocolV2Writer } from './protocol-v2-writer';
import {
  normalizeBytes32Hash,
  toAgentBytes32,
  toPaymentBytes32,
  toProviderBytes32,
  toWorkspaceBytes32,
} from './v2-ids';

const CONTRACT = 'AegoraPaymentManager';
const AUTHORIZE_FN = 'authorizeWithApprovers';

/** Matches `AegoraPaymentManager.MAX_APPROVERS`. */
const MAX_APPROVERS = 16;

/** `IAegoraPaymentManager.AuthStatus`. */
export const AUTH_STATUS = {
  NONE: 0,
  AUTHORIZED: 1,
  CONSUMED: 2,
  REVOKED: 3,
} as const;

/** Signatures are checked on chain (EOA or ERC-1271). Addresses must be workspace approvers. */
export type PaymentApprovalSignature = {
  approver: string;
  signature: string;
};

/** Business-level input. Hashing into bytes32 and checksumming happen inside this adapter. */
export type PaymentManagerV2AuthorizeInput = {
  /** Payment request id; hashed to the on-chain `paymentId`. */
  paymentId: string;
  workspaceId: string;
  agentId: string;
  providerId: string;
  payTo: string;
  asset: string;
  amountBaseUnits: bigint;
  policyHash: string;
  policyVersion: bigint;
  requestFingerprint: string;
  /** bytes32 approval reference, zero when there is none. Not covered by approver signatures. */
  approvalRef: string;
  expiresAt: bigint;
  requiresApproval: boolean;
  approvals: readonly PaymentApprovalSignature[];
};

export type AuthorizationState = {
  status: number;
  agentId: string;
  payTo: string;
  asset: string;
  amountBaseUnits: bigint;
  expiresAt: bigint;
  approverCount: number;
};

type AuthorizationStruct = {
  paymentId: string;
  workspaceId: string;
  agentId: string;
  providerId: string;
  payTo: string;
  asset: string;
  amountBaseUnits: bigint;
  policyHash: string;
  policyVersion: bigint;
  requestFingerprint: string;
  approvalRef: string;
  hook: string;
  hookDataHash: string;
  expiresAt: bigint;
  requiresApproval: boolean;
};

export type PaymentManagerV2Options = {
  chainId: number;
};

/**
 * Protocol V2 `AegoraPaymentManager` writes and reads, through the shared `ProtocolV2Writer`.
 *
 * - Authorizations always go through `authorizeWithApprovers`. With no approvers this is the
 *   ALLOW path, which the contract accepts only under the agent's autonomous limit.
 * - REVIEW payments without approver signatures fail before any transaction is sent.
 * - Approver signatures are checked against the locally computed EIP-712 digest first. If that
 *   digest differs from `hashPaymentApproval` on chain, the write is refused.
 * - Replaying an identical authorization returns the original event. A different authorization
 *   under the same paymentId fails with `PaymentIdAlreadyUsed`.
 */
export class PaymentManagerV2Adapter {
  constructor(
    private readonly manager: Contract,
    private readonly writer: ProtocolV2Writer,
    private readonly options: PaymentManagerV2Options,
  ) {}

  async authorize(
    input: PaymentManagerV2AuthorizeInput,
  ): Promise<ChainWriteResult> {
    const approvals = sortApprovals(input.approvals);
    if (input.requiresApproval && approvals.length === 0) {
      throw new ChainRevertError(
        'ApprovalsRequired: REVIEW payment has no approver signatures',
        CONTRACT,
        AUTHORIZE_FN,
      );
    }

    const struct = toAuthorizationStruct(input);
    const existing = await this.manager.getAuthorization(struct.paymentId);
    if (Number(existing.status) !== AUTH_STATUS.NONE) {
      if (!sameAuthorization(existing, struct, approvals.length)) {
        throw new ChainRevertError(
          'PaymentIdAlreadyUsed',
          CONTRACT,
          AUTHORIZE_FN,
        );
      }
      return this.writer.findEvent(
        this.manager,
        'AuthorizationRecorded',
        [struct.paymentId, struct.workspaceId, struct.agentId],
        (args) =>
          matchesRecorded(args, struct, approvals.length, this.options.chainId),
      );
    }

    if (approvals.length > 0) {
      await this.assertDigestMatches(struct);
    }

    return this.writer.send(this.manager, CONTRACT, AUTHORIZE_FN, [
      struct,
      approvals.map((approval) => approval.approver),
      approvals.map((approval) => approval.signature),
    ]);
  }

  /** Read-only: the view the settlement path checks before paying. */
  async isReadyForSettlement(input: {
    paymentId: string;
    agentId: string;
    payTo: string;
    asset: string;
    amountBaseUnits: bigint;
  }): Promise<boolean> {
    return Boolean(
      await this.manager.isReadyForSettlement(
        toPaymentBytes32(input.paymentId),
        toAgentBytes32(input.agentId),
        ethers.getAddress(input.payTo),
        ethers.getAddress(input.asset),
        input.amountBaseUnits,
        ethers.ZeroAddress,
        ethers.ZeroHash,
      ),
    );
  }

  async getAuthorization(paymentId: string): Promise<AuthorizationState> {
    const auth = await this.manager.getAuthorization(
      toPaymentBytes32(paymentId),
    );
    return {
      status: Number(auth.status),
      agentId: String(auth.agentId),
      payTo: String(auth.payTo),
      asset: String(auth.asset),
      amountBaseUnits: BigInt(auth.amountBaseUnits),
      expiresAt: BigInt(auth.expiresAt),
      approverCount: Number(auth.approverCount),
    };
  }

  private async assertDigestMatches(
    struct: AuthorizationStruct,
  ): Promise<void> {
    const domain = paymentApprovalDomain(
      this.options.chainId,
      await this.manager.getAddress(),
    );
    const local = paymentApprovalDigest(domain, toApprovalMessage(struct));
    const onChain = String(await this.manager.hashPaymentApproval(struct));
    if (local.toLowerCase() !== onChain.toLowerCase()) {
      throw new ChainConfigError(
        'PaymentApproval digest mismatch: off-chain EIP-712 encoding differs from AegoraPaymentManager',
      );
    }
  }
}

/**
 * The EIP-712 `PaymentApproval` message an approver signs for this authorization: the same
 * fields `authorize` sends, normalized the same way. Sign it with `paymentApprovalDomain`.
 */
export function paymentApprovalMessageFor(
  input: PaymentManagerV2AuthorizeInput,
): PaymentApprovalMessage {
  return toApprovalMessage(toAuthorizationStruct(input));
}

function toAuthorizationStruct(
  input: PaymentManagerV2AuthorizeInput,
): AuthorizationStruct {
  return {
    paymentId: toPaymentBytes32(input.paymentId),
    workspaceId: toWorkspaceBytes32(input.workspaceId),
    agentId: toAgentBytes32(input.agentId),
    providerId: toProviderBytes32(input.providerId),
    payTo: ethers.getAddress(input.payTo),
    asset: ethers.getAddress(input.asset),
    amountBaseUnits: input.amountBaseUnits,
    policyHash: normalizeBytes32Hash(input.policyHash, 'policyHash'),
    policyVersion: input.policyVersion,
    requestFingerprint: normalizeBytes32Hash(
      input.requestFingerprint,
      'requestFingerprint',
    ),
    approvalRef: normalizeBytes32Hash(input.approvalRef, 'approvalRef'),
    hook: ethers.ZeroAddress,
    hookDataHash: ethers.ZeroHash,
    expiresAt: input.expiresAt,
    requiresApproval: input.requiresApproval,
  };
}

function toApprovalMessage(
  struct: AuthorizationStruct,
): PaymentApprovalMessage {
  return {
    paymentId: struct.paymentId,
    workspaceId: struct.workspaceId,
    agentId: struct.agentId,
    providerId: struct.providerId,
    payTo: struct.payTo,
    asset: struct.asset,
    amountBaseUnits: struct.amountBaseUnits,
    policyHash: struct.policyHash,
    policyVersion: struct.policyVersion,
    requestFingerprint: struct.requestFingerprint,
    hook: struct.hook,
    hookDataHash: struct.hookDataHash,
    expiresAt: struct.expiresAt,
  };
}

/**
 * Checksums, sorts ascending and rejects duplicates. The contract requires strictly ascending
 * approver addresses, which also rules out a signer counted twice.
 */
function sortApprovals(
  approvals: readonly PaymentApprovalSignature[],
): Array<{ approver: string; signature: string }> {
  const normalized = approvals.map((approval) => {
    if (!ethers.isHexString(approval.signature)) {
      throw new ChainConfigError('approver signature must be 0x-prefixed hex');
    }
    return {
      approver: ethers.getAddress(approval.approver),
      signature: approval.signature,
    };
  });
  if (normalized.length > MAX_APPROVERS) {
    throw new ChainRevertError('TooManyApprovals', CONTRACT, AUTHORIZE_FN);
  }
  normalized.sort((a, b) => {
    const left = BigInt(a.approver);
    const right = BigInt(b.approver);
    return left < right ? -1 : left > right ? 1 : 0;
  });
  for (let i = 1; i < normalized.length; i += 1) {
    if (normalized[i].approver === normalized[i - 1].approver) {
      throw new ChainRevertError(
        'ApproverOrderInvalid: duplicate approver',
        CONTRACT,
        AUTHORIZE_FN,
      );
    }
  }
  return normalized;
}

function sameAuthorization(
  existing: ethers.Result,
  struct: AuthorizationStruct,
  approverCount: number,
): boolean {
  return (
    String(existing.workspaceId).toLowerCase() === struct.workspaceId &&
    String(existing.agentId).toLowerCase() === struct.agentId &&
    String(existing.providerId).toLowerCase() === struct.providerId &&
    String(existing.payTo).toLowerCase() === struct.payTo.toLowerCase() &&
    String(existing.asset).toLowerCase() === struct.asset.toLowerCase() &&
    BigInt(existing.amountBaseUnits) === struct.amountBaseUnits &&
    String(existing.policyHash).toLowerCase() === struct.policyHash &&
    BigInt(existing.policyVersion) === struct.policyVersion &&
    String(existing.requestFingerprint).toLowerCase() ===
      struct.requestFingerprint &&
    String(existing.approvalRef).toLowerCase() === struct.approvalRef &&
    String(existing.hook) === ethers.ZeroAddress &&
    String(existing.hookDataHash).toLowerCase() === ethers.ZeroHash &&
    BigInt(existing.expiresAt) === struct.expiresAt &&
    Number(existing.approverCount) === approverCount
  );
}

function matchesRecorded(
  args: ethers.Result,
  struct: AuthorizationStruct,
  approverCount: number,
  chainId: number,
): boolean {
  return (
    String(args.workspaceId).toLowerCase() === struct.workspaceId &&
    String(args.agentId).toLowerCase() === struct.agentId &&
    String(args.providerId).toLowerCase() === struct.providerId &&
    String(args.payTo).toLowerCase() === struct.payTo.toLowerCase() &&
    String(args.asset).toLowerCase() === struct.asset.toLowerCase() &&
    BigInt(args.amountBaseUnits) === struct.amountBaseUnits &&
    String(args.policyHash).toLowerCase() === struct.policyHash &&
    BigInt(args.policyVersion) === struct.policyVersion &&
    String(args.requestFingerprint).toLowerCase() ===
      struct.requestFingerprint &&
    String(args.approvalRef).toLowerCase() === struct.approvalRef &&
    BigInt(args.expiresAt) === struct.expiresAt &&
    Number(args.approverCount) === approverCount &&
    BigInt(args.chainId) === BigInt(chainId)
  );
}
