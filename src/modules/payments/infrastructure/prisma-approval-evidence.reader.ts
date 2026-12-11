import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppError } from '../../../app/errors/app-error';
import { ErrorCodes } from '../../../app/errors/error-codes';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import {
  WorkspacePermissions,
  roleAllows,
  type WorkspaceRoleName,
} from '../../identity/workspace-permissions';
import type {
  ApprovalEvidenceReader,
  ReviewApprovalEvidence,
} from '../ports/approval-evidence.port';

@Injectable()
export class PrismaApprovalEvidenceReader implements ApprovalEvidenceReader {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  async loadVerifiedReviewEvidence(input: {
    workspaceId: string;
    approvalId: string;
    now: Date;
  }): Promise<ReviewApprovalEvidence | null> {
    const mode = (this.config.get<string>('PAYMENT_MANAGER_MODE') ?? '')
      .trim()
      .toLowerCase();
    if (mode !== 'rpc-v2') {
      return null;
    }

    const approval = await this.prisma.approvalRequest.findFirst({
      where: { id: input.approvalId, workspaceId: input.workspaceId },
      include: { signatures: { orderBy: { createdAt: 'asc' } } },
    });
    if (!approval || !approval.authorizationExpiresAt) {
      throw new AppError(
        ErrorCodes.PAYMENT_SETTLEMENT_DENIED,
        'DECISION_STALE: approval signing payload expiry is missing',
        409,
      );
    }
    if (approval.authorizationExpiresAt.getTime() <= input.now.getTime()) {
      throw new AppError(
        ErrorCodes.PAYMENT_SETTLEMENT_DENIED,
        'DECISION_STALE: approval signing payload has expired',
        409,
      );
    }
    if (approval.signatures.length === 0) {
      throw new AppError(
        ErrorCodes.PAYMENT_SETTLEMENT_DENIED,
        'REVIEW payment has no stored approver signatures',
        409,
      );
    }

    // Re-check off chain that each signer is still a member with approvals:decide
    // and the same linked wallet (ADR-0018 fail-closed invariant).
    for (const sig of approval.signatures) {
      const wallet = await this.prisma.userWallet.findUnique({
        where: { address: sig.approverAddress },
        select: { userSubject: true, address: true },
      });
      if (!wallet) {
        throw new AppError(
          ErrorCodes.PAYMENT_SETTLEMENT_DENIED,
          `Approver wallet ${sig.approverAddress} is no longer linked`,
          409,
        );
      }
      const membership = await this.prisma.workspaceMembership.findUnique({
        where: {
          workspaceId_userSubject: {
            workspaceId: input.workspaceId,
            userSubject: wallet.userSubject,
          },
        },
        select: { role: true },
      });
      if (
        !membership ||
        !roleAllows(
          membership.role as WorkspaceRoleName,
          WorkspacePermissions.APPROVALS_DECIDE,
        )
      ) {
        throw new AppError(
          ErrorCodes.PAYMENT_SETTLEMENT_DENIED,
          `Approver ${sig.approverAddress} no longer holds approvals:decide in this workspace`,
          409,
        );
      }
    }

    return {
      authorizationExpiresAt: approval.authorizationExpiresAt,
      approvals: approval.signatures.map((s) => ({
        approver: s.approverAddress,
        signature: s.signature,
      })),
    };
  }
}
