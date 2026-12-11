import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getAddress } from 'ethers';
import { AppError } from '../../../app/errors/app-error';
import { ErrorCodes } from '../../../app/errors/error-codes';
import {
  APPROVAL_REPOSITORY,
  type ApprovalRepository,
} from '../../approvals/ports/approval.repository';
import {
  WORKSPACE_ACCESS,
  type WorkspaceAccess,
} from '../../identity/ports/workspace-access.port';
import { WorkspacePermissions } from '../../identity/workspace-permissions';
import {
  WALLET_REPOSITORY,
  type WalletRepository,
} from '../../wallets/ports/wallet.repository';
import type {
  ApprovalEvidenceReader,
  ReviewApprovalEvidence,
} from '../ports/approval-evidence.port';

/**
 * Loads the stored approver signatures for a REVIEW settlement in rpc-v2 mode and re-checks,
 * off chain, that each signer may still approve: the wallet is still linked to the same person,
 * and that person still holds approvals:decide here. Reads through the owning modules' ports.
 */
@Injectable()
export class PrismaApprovalEvidenceReader implements ApprovalEvidenceReader {
  constructor(
    private readonly config: ConfigService,
    @Inject(APPROVAL_REPOSITORY)
    private readonly approvals: ApprovalRepository,
    @Inject(WALLET_REPOSITORY) private readonly wallets: WalletRepository,
    @Inject(WORKSPACE_ACCESS) private readonly access: WorkspaceAccess,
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

    const approval = await this.approvals.findById(input.approvalId);
    if (
      !approval ||
      approval.workspaceId !== input.workspaceId ||
      !approval.authorizationExpiresAt
    ) {
      throw denied(
        'DECISION_STALE: approval signing payload expiry is missing',
      );
    }
    if (approval.authorizationExpiresAt.getTime() <= input.now.getTime()) {
      throw denied('DECISION_STALE: approval signing payload has expired');
    }

    const signatures = await this.approvals.listSignatures(approval.id);
    if (signatures.length === 0) {
      throw denied('REVIEW payment has no stored approver signatures');
    }

    for (const sig of signatures) {
      const wallet = await this.wallets.findByAddress(sig.approverAddress);
      if (
        !wallet ||
        getAddress(wallet.address) !== getAddress(sig.approverAddress)
      ) {
        throw denied(
          `Approver wallet ${sig.approverAddress} is no longer linked`,
        );
      }
      try {
        await this.access.assertCan(
          wallet.userSubject,
          input.workspaceId,
          WorkspacePermissions.APPROVALS_DECIDE,
        );
      } catch {
        throw denied(
          `Approver ${sig.approverAddress} no longer holds approvals:decide in this workspace`,
        );
      }
    }

    return {
      authorizationExpiresAt: approval.authorizationExpiresAt,
      approvals: signatures.map((s) => ({
        approver: s.approverAddress,
        signature: s.signature,
      })),
    };
  }
}

function denied(message: string): AppError {
  return new AppError(ErrorCodes.PAYMENT_SETTLEMENT_DENIED, message, 409);
}
