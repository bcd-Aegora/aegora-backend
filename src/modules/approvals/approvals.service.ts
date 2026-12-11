import { Inject, Injectable, Optional } from '@nestjs/common';
import { getAddress, verifyTypedData } from 'ethers';
import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';
import {
  PAYMENT_APPROVAL_TYPES,
  paymentApprovalDigest,
} from '../../infrastructure/blockchain/v2/payment-approval-typed-data';
import { paymentApprovalMessageFor } from '../../infrastructure/blockchain/v2/payment-manager-v2.adapter';
import { toPaymentManagerV2Input } from '../../infrastructure/blockchain/v2/payment-manager-v2-input';
import type { WorkspaceAccess } from '../identity/ports/workspace-access.port';
import { WORKSPACE_ACCESS } from '../identity/ports/workspace-access.port';
import { WorkspacePermissions } from '../identity/workspace-permissions';
import { APPROVAL_SETTLEMENT_TTL_MS } from '../payments/domain/settlement-guard';
import { BUDGET_PORT, type BudgetPort } from '../risk/ports/budget.port';
import {
  WEBHOOK_DISPATCHER,
  type WebhookDispatcher,
} from '../webhooks/ports/webhook-dispatcher.port';
import type { ApprovalRecord } from './domain/approval';
import { ApprovalStatuses } from './domain/approval-status';
import {
  APPROVAL_REPOSITORY,
  type ApprovalRepository,
  type ApprovalSignatureInput,
} from './ports/approval.repository';
import {
  APPROVAL_SIGNING_CONTEXT,
  type ApprovalSigningContextPort,
  type ApprovalSigningPaymentContext,
} from './ports/approval-signing.port';

export type DecideApprovalCommand = {
  workspaceId: string;
  userSubject: string;
  approvalId: string;
  note?: string | null;
  signature?: string | null;
  now?: Date;
};

export type ApprovalSigningPayload = {
  domain: {
    name: string;
    version: string;
    chainId: number;
    verifyingContract: string;
  };
  types: Record<string, Array<{ name: string; type: string }>>;
  primaryType: 'PaymentApproval';
  message: Record<string, string>;
};

/** The domain fields of `paymentApprovalDomain`, in EIP-712 order, as wallets expect them. */
const EIP712_DOMAIN_TYPE = [
  { name: 'name', type: 'string' },
  { name: 'version', type: 'string' },
  { name: 'chainId', type: 'uint256' },
  { name: 'verifyingContract', type: 'address' },
] as const;

@Injectable()
export class ApprovalsService {
  constructor(
    @Inject(APPROVAL_REPOSITORY) private readonly approvals: ApprovalRepository,
    @Inject(WORKSPACE_ACCESS) private readonly workspaceAccess: WorkspaceAccess,
    @Optional() @Inject(BUDGET_PORT) private readonly budget?: BudgetPort,
    @Optional()
    @Inject(WEBHOOK_DISPATCHER)
    private readonly webhooks?: WebhookDispatcher,
    @Optional()
    @Inject(APPROVAL_SIGNING_CONTEXT)
    private readonly signingContext?: ApprovalSigningContextPort,
  ) {}

  async list(
    workspaceId: string,
    userSubject: string,
    status?: (typeof ApprovalStatuses)[keyof typeof ApprovalStatuses],
  ): Promise<ApprovalRecord[]> {
    await this.workspaceAccess.assertCan(
      userSubject,
      workspaceId,
      WorkspacePermissions.APPROVALS_READ,
    );
    const rows = await this.approvals.listByWorkspace(workspaceId, status);
    return Promise.all(
      rows.map((row) => this.materializeExpiry(row, new Date())),
    );
  }

  async get(
    workspaceId: string,
    userSubject: string,
    approvalId: string,
    now = new Date(),
  ): Promise<ApprovalRecord> {
    await this.workspaceAccess.assertCan(
      userSubject,
      workspaceId,
      WorkspacePermissions.APPROVALS_READ,
    );
    const row = await this.requireInWorkspace(workspaceId, approvalId);
    return this.materializeExpiry(row, now);
  }

  async getSigningPayload(input: {
    workspaceId: string;
    userSubject: string;
    approvalId: string;
    now?: Date;
  }): Promise<ApprovalSigningPayload> {
    await this.workspaceAccess.assertCan(
      input.userSubject,
      input.workspaceId,
      WorkspacePermissions.APPROVALS_DECIDE,
    );
    const now = input.now ?? new Date();
    const current = await this.materializeExpiry(
      await this.requireInWorkspace(input.workspaceId, input.approvalId),
      now,
    );
    if (current.status === ApprovalStatuses.EXPIRED) {
      throw new AppError(
        ErrorCodes.APPROVAL_EXPIRED,
        'Approval has expired and cannot be signed',
        409,
      );
    }
    if (current.status !== ApprovalStatuses.PENDING) {
      throw new AppError(
        ErrorCodes.APPROVAL_NOT_PENDING,
        `Approval is ${current.status} and cannot be signed`,
        409,
      );
    }
    if (!this.signingContext) {
      throw new AppError(
        ErrorCodes.INTERNAL_ERROR,
        'Approval signing context is not configured',
        500,
      );
    }
    // Refuse before a payload is issued, so a wallet prompt never opens for a signature that cannot count.
    if (
      this.signingContext.isRpcV2Mode() &&
      !(await this.signingContext.getCallerLinkedWallet(input.userSubject))
    ) {
      throw walletNotLinked();
    }

    const ctx = await this.signingContext.loadSigningContext({
      approvalId: current.id,
      workspaceId: input.workspaceId,
    });

    // Fixed expiry = issue time + 60 minutes, in whole seconds (ADR-0018).
    const expiresAtSeconds = Math.floor(
      (now.getTime() + APPROVAL_SETTLEMENT_TTL_MS) / 1000,
    );
    const authorizationExpiresAt = new Date(expiresAtSeconds * 1000);
    if (
      !(await this.approvals.setAuthorizationExpiresAt(
        current.id,
        authorizationExpiresAt,
      ))
    ) {
      throw new AppError(
        ErrorCodes.APPROVAL_NOT_PENDING,
        'Approval was decided while the signing payload was being issued',
        409,
      );
    }

    const message = approvalMessageFor(ctx, current.id, authorizationExpiresAt);

    return {
      domain: {
        name: String(ctx.domain.name ?? 'AegoraPaymentManager'),
        version: String(ctx.domain.version ?? '2'),
        chainId: Number(ctx.domain.chainId),
        verifyingContract: String(ctx.domain.verifyingContract),
      },
      types: {
        // Wallets (eth_signTypedData_v4) hash the domain from this entry; without it MetaMask
        // signs an empty domain and the signature recovers to a different address.
        EIP712Domain: EIP712_DOMAIN_TYPE.map((f) => ({ ...f })),
        PaymentApproval: PAYMENT_APPROVAL_TYPES.PaymentApproval.map((f) => ({
          name: f.name,
          type: f.type,
        })),
      },
      primaryType: 'PaymentApproval',
      message: {
        paymentId: message.paymentId,
        workspaceId: message.workspaceId,
        agentId: message.agentId,
        providerId: message.providerId,
        payTo: message.payTo,
        asset: message.asset,
        amountBaseUnits: message.amountBaseUnits.toString(),
        policyHash: message.policyHash,
        policyVersion: message.policyVersion.toString(),
        requestFingerprint: message.requestFingerprint,
        hook: message.hook,
        hookDataHash: message.hookDataHash,
        expiresAt: message.expiresAt.toString(),
      },
    };
  }

  async approve(command: DecideApprovalCommand): Promise<ApprovalRecord> {
    return this.decide(command, ApprovalStatuses.APPROVED);
  }

  async reject(command: DecideApprovalCommand): Promise<ApprovalRecord> {
    return this.decide(command, ApprovalStatuses.REJECTED);
  }

  private async decide(
    command: DecideApprovalCommand,
    nextStatus:
      typeof ApprovalStatuses.APPROVED | typeof ApprovalStatuses.REJECTED,
  ): Promise<ApprovalRecord> {
    await this.workspaceAccess.assertCan(
      command.userSubject,
      command.workspaceId,
      WorkspacePermissions.APPROVALS_DECIDE,
    );
    const now = command.now ?? new Date();
    const current = await this.materializeExpiry(
      await this.requireInWorkspace(command.workspaceId, command.approvalId),
      now,
    );

    if (current.status === ApprovalStatuses.EXPIRED) {
      throw new AppError(
        ErrorCodes.APPROVAL_EXPIRED,
        'Approval has expired and cannot be decided',
        409,
      );
    }
    if (current.status !== ApprovalStatuses.PENDING) {
      throw new AppError(
        ErrorCodes.APPROVAL_NOT_PENDING,
        `Approval is ${current.status} and cannot be decided again`,
        409,
      );
    }

    let verifiedSignature: ApprovalSignatureInput | undefined;
    if (
      nextStatus === ApprovalStatuses.APPROVED &&
      this.signingContext?.isRpcV2Mode()
    ) {
      const sig = command.signature?.trim();
      if (!sig) {
        throw new AppError(
          ErrorCodes.APPROVAL_SIGNATURE_INVALID,
          'An EIP-712 approver signature is required to approve REVIEW payments in rpc-v2 mode.',
          400,
        );
      }
      if (!current.authorizationExpiresAt) {
        throw new AppError(
          ErrorCodes.APPROVAL_SIGNATURE_INVALID,
          'Fetch GET /v1/approvals/:id/signing-payload before submitting an approval signature.',
          400,
        );
      }
      const linkedWallet = await this.signingContext.getCallerLinkedWallet(
        command.userSubject,
      );
      if (!linkedWallet) {
        throw walletNotLinked();
      }

      const ctx = await this.signingContext.loadSigningContext({
        approvalId: current.id,
        workspaceId: command.workspaceId,
      });
      const message = approvalMessageFor(
        ctx,
        current.id,
        current.authorizationExpiresAt,
      );

      let recovered: string;
      try {
        recovered = getAddress(
          verifyTypedData(
            ctx.domain,
            {
              PaymentApproval: PAYMENT_APPROVAL_TYPES.PaymentApproval.map(
                (f) => ({ name: f.name, type: f.type }),
              ),
            },
            message,
            sig,
          ),
        );
      } catch {
        throw new AppError(
          ErrorCodes.APPROVAL_SIGNATURE_INVALID,
          'Invalid EIP-712 approval signature.',
          400,
        );
      }

      const expectedWallet = getAddress(linkedWallet);
      if (recovered !== expectedWallet) {
        throw new AppError(
          ErrorCodes.APPROVAL_SIGNATURE_INVALID,
          'Approval signature does not match your linked wallet address.',
          400,
        );
      }

      const onChain = await this.signingContext.checkOnChainApprover({
        workspaceId: command.workspaceId,
        userSubject: command.userSubject,
        approverAddress: expectedWallet,
      });
      if (!onChain.isActiveOnChain) {
        throw new AppError(
          ErrorCodes.APPROVER_NOT_REGISTERED,
          onChain.syncPending
            ? 'Your linked wallet is still syncing as a workspace approver on chain. Retry shortly.'
            : 'Your linked wallet is not registered as an active approver for this workspace on chain.',
          409,
        );
      }

      verifiedSignature = {
        approverAddress: expectedWallet,
        signature: sig,
        digest: paymentApprovalDigest(ctx.domain, message),
      };
    }

    const updated = await this.approvals.decide({
      id: current.id,
      status: nextStatus,
      decidedBySubject: command.userSubject,
      decidedAt: now,
      decisionNote: command.note?.trim() ? command.note.trim() : null,
      signature: verifiedSignature,
      signedAuthorizationExpiresAt: verifiedSignature
        ? (current.authorizationExpiresAt ?? undefined)
        : undefined,
    });
    if (!updated) {
      // Lost a race: someone decided it, or the signing payload was reissued after this signature.
      if (await this.approvals.findById(current.id)) {
        throw new AppError(
          ErrorCodes.APPROVAL_NOT_PENDING,
          verifiedSignature
            ? 'The approval changed while you signed: it was decided, or its signing payload was reissued. Reload it and sign again if it is still pending.'
            : 'Approval was decided by someone else',
          409,
        );
      }
      throw new AppError(
        ErrorCodes.APPROVAL_NOT_FOUND,
        'Approval not found',
        404,
      );
    }

    if (this.budget && nextStatus === ApprovalStatuses.REJECTED) {
      await this.budget.release(updated.paymentRequestId);
    }

    if (this.webhooks) {
      const event =
        nextStatus === ApprovalStatuses.APPROVED
          ? 'approval.approved'
          : 'approval.rejected';
      void this.webhooks
        .dispatchEvent(updated.workspaceId, event, {
          approvalId: updated.id,
          paymentRequestId: updated.paymentRequestId,
          status: updated.status,
          decidedBySubject: updated.decidedBySubject,
          decidedAt: updated.decidedAt?.toISOString() ?? null,
        })
        .catch(() => {});
    }

    return updated;
  }

  private async requireInWorkspace(
    workspaceId: string,
    approvalId: string,
  ): Promise<ApprovalRecord> {
    const row = await this.approvals.findById(approvalId);
    if (!row || row.workspaceId !== workspaceId) {
      throw new AppError(
        ErrorCodes.APPROVAL_NOT_FOUND,
        'Approval not found',
        404,
      );
    }
    return row;
  }

  private async materializeExpiry(
    row: ApprovalRecord,
    now: Date,
  ): Promise<ApprovalRecord> {
    if (
      row.status === ApprovalStatuses.PENDING &&
      row.expiresAt.getTime() <= now.getTime()
    ) {
      const expired = await this.approvals.decide({
        id: row.id,
        status: ApprovalStatuses.EXPIRED,
        decidedBySubject: null,
        decidedAt: now,
        decisionNote: null,
      });
      if (this.budget) {
        await this.budget.release(row.paymentRequestId);
      }
      return (
        expired ?? { ...row, status: ApprovalStatuses.EXPIRED, decidedAt: now }
      );
    }
    return row;
  }
}

function walletNotLinked(): AppError {
  return new AppError(
    ErrorCodes.APPROVAL_WALLET_NOT_LINKED,
    'Link your approval wallet in Settings before approving REVIEW payments.',
    400,
  );
}

/** The PaymentApproval message for this approval: built from the same input settlement sends. */
function approvalMessageFor(
  ctx: ApprovalSigningPaymentContext,
  approvalId: string,
  expiresAt: Date,
) {
  return paymentApprovalMessageFor(
    toPaymentManagerV2Input({
      paymentId: ctx.paymentId,
      workspaceId: ctx.workspaceId,
      agentId: ctx.agentId,
      providerId: ctx.providerId,
      approvalRef: approvalId,
      payTo: ctx.payTo,
      assetAddress: ctx.assetAddress,
      amountBaseUnits: ctx.amountBaseUnits,
      policyHash: ctx.policyHash,
      policyVersion: ctx.policyVersion,
      requestFingerprint: ctx.requestFingerprint,
      requiresApproval: true,
      expiresAt,
    }),
  );
}
