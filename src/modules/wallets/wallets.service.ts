import { randomBytes } from 'node:crypto';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getAddress, verifyMessage } from 'ethers';
import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';
import {
  CHAIN_SYNC_PORT,
  type ChainSyncPort,
} from '../chain-sync/ports/chain-sync.port';
import type { CurrentAuthContext } from '../identity/current-auth';
import {
  WorkspacePermissions,
  roleAllows,
  type WorkspaceRoleName,
} from '../identity/workspace-permissions';
import { buildEip4361Message } from './domain/eip4361-message';
import {
  APPROVER_STATUS_READER,
  WALLET_REPOSITORY,
  type ApproverStatus,
  type ApproverStatusReader,
  type WalletRepository,
} from './ports/wallet.repository';

export const WALLET_CHALLENGE_TTL_MS = 10 * 60 * 1000;

export type LinkedWalletSummary = {
  address: string;
  approverStatus: ApproverStatus;
};

export type WalletChallengeResult = {
  nonce: string;
  message: string;
  expiresAt: Date;
};

@Injectable()
export class WalletsService {
  constructor(
    @Inject(WALLET_REPOSITORY)
    private readonly repo: WalletRepository,
    @Optional()
    @Inject(APPROVER_STATUS_READER)
    private readonly approverStatusReader?: ApproverStatusReader,
    @Optional()
    private readonly config?: ConfigService,
    @Optional()
    @Inject(CHAIN_SYNC_PORT)
    private readonly chainSync?: ChainSyncPort,
  ) {}

  async createChallenge(input: {
    userSubject: string;
    auth: CurrentAuthContext;
    address?: string;
    now?: Date;
  }): Promise<WalletChallengeResult> {
    this.assertUserToken(input.auth);

    let expectedAddress: string | null = null;
    if (input.address !== undefined) {
      try {
        expectedAddress = getAddress(input.address);
      } catch {
        throw new AppError(
          ErrorCodes.VALIDATION_ERROR,
          'Invalid EVM address.',
          400,
        );
      }
    }

    const issuedAt = input.now ?? new Date();
    const expiresAt = new Date(issuedAt.getTime() + WALLET_CHALLENGE_TTL_MS);
    const nonce = randomBytes(16).toString('hex');

    const uri =
      this.config?.get<string>('CONSOLE_ORIGIN') ?? 'https://app.aegora.xyz';
    let domain = 'app.aegora.xyz';
    try {
      domain = new URL(uri).host;
    } catch {
      // Fallback to default domain if CONSOLE_ORIGIN is not a valid URL.
    }
    const rawChainId = this.config?.get<string | number>('CHAIN_ID');
    const parsedChainId = Number(rawChainId);
    const chainId =
      Number.isInteger(parsedChainId) && parsedChainId > 0
        ? parsedChainId
        : 84532;

    const message = buildEip4361Message({
      domain,
      address: expectedAddress ?? undefined,
      statement:
        'Link this wallet to your Aegora account to sign REVIEW payment approvals.',
      uri,
      chainId,
      nonce,
      issuedAt,
      expiresAt,
    });

    await this.repo.createChallenge({
      userSubject: input.userSubject,
      expectedAddress,
      nonce,
      message,
      expiresAt,
    });

    return { nonce, message, expiresAt };
  }

  async linkWallet(input: {
    userSubject: string;
    auth: CurrentAuthContext;
    signature: string;
    nonce?: string;
    now?: Date;
  }): Promise<LinkedWalletSummary> {
    this.assertUserToken(input.auth);

    const now = input.now ?? new Date();
    const challenge = input.nonce
      ? await this.repo.findChallengeByNonce(input.nonce)
      : await this.repo.findLatestChallengeForUser(input.userSubject);

    if (!challenge || challenge.userSubject !== input.userSubject) {
      throw new AppError(
        ErrorCodes.WALLET_CHALLENGE_NOT_FOUND,
        'No wallet link challenge found. Request a new challenge first.',
        400,
      );
    }

    if (challenge.usedAt !== null) {
      throw new AppError(
        ErrorCodes.WALLET_CHALLENGE_USED,
        'This wallet link challenge has already been used. Request a new challenge.',
        400,
      );
    }

    if (challenge.expiresAt.getTime() <= now.getTime()) {
      throw new AppError(
        ErrorCodes.WALLET_CHALLENGE_EXPIRED,
        'This wallet link challenge has expired. Request a new challenge.',
        400,
      );
    }

    let recoveredAddress: string;
    try {
      recoveredAddress = getAddress(
        verifyMessage(challenge.message, input.signature),
      );
    } catch {
      throw new AppError(
        ErrorCodes.WALLET_SIGNATURE_INVALID,
        'Invalid wallet signature.',
        400,
      );
    }

    if (
      challenge.expectedAddress !== null &&
      recoveredAddress !== challenge.expectedAddress
    ) {
      throw new AppError(
        ErrorCodes.WALLET_SIGNATURE_INVALID,
        'Signature does not match the challenged wallet address.',
        400,
      );
    }

    const existingOwner = await this.repo.findByAddress(recoveredAddress);
    if (existingOwner && existingOwner.userSubject !== input.userSubject) {
      throw new AppError(
        ErrorCodes.WALLET_ADDRESS_ALREADY_LINKED,
        'This wallet address is already linked to another user.',
        409,
      );
    }

    const marked = await this.repo.markChallengeUsed(challenge.id, now);
    if (!marked) {
      throw new AppError(
        ErrorCodes.WALLET_CHALLENGE_USED,
        'This wallet link challenge has already been used. Request a new challenge.',
        400,
      );
    }

    const { wallet, previousAddress } = await this.repo.upsertUserWallet({
      userSubject: input.userSubject,
      address: recoveredAddress,
    });

    await this.syncApproverForUser({
      userSubject: input.userSubject,
      activateAddress: wallet.address,
      deactivateAddress:
        previousAddress && previousAddress !== wallet.address
          ? previousAddress
          : null,
    });

    const approverStatus = await this.readApproverStatus(
      input.userSubject,
      wallet.address,
    );

    return {
      address: wallet.address,
      approverStatus,
    };
  }

  async unlinkWallet(input: {
    userSubject: string;
    auth: CurrentAuthContext;
  }): Promise<{ unlinked: boolean }> {
    this.assertUserToken(input.auth);
    const removed = await this.repo.deleteByUserSubject(input.userSubject);
    if (removed) {
      await this.syncApproverForUser({
        userSubject: input.userSubject,
        activateAddress: null,
        deactivateAddress: removed.address,
      });
    }
    return { unlinked: removed !== null };
  }

  async getLinkedWallet(
    userSubject: string,
  ): Promise<LinkedWalletSummary | null> {
    const wallet = await this.repo.findByUserSubject(userSubject);
    if (!wallet) {
      return null;
    }
    const approverStatus = await this.readApproverStatus(
      userSubject,
      wallet.address,
    );
    return {
      address: wallet.address,
      approverStatus,
    };
  }

  private async readApproverStatus(
    userSubject: string,
    address: string,
  ): Promise<ApproverStatus> {
    if (!this.approverStatusReader) {
      return 'none';
    }
    return this.approverStatusReader.getApproverStatus({
      userSubject,
      address,
    });
  }

  private async syncApproverForUser(input: {
    userSubject: string;
    activateAddress: string | null;
    deactivateAddress: string | null;
  }): Promise<void> {
    if (!this.chainSync || !this.repo.listUserWorkspaceRoles) {
      return;
    }
    const memberships = await this.repo.listUserWorkspaceRoles(
      input.userSubject,
    );
    for (const m of memberships) {
      if (input.deactivateAddress) {
        await this.chainSync.enqueueSetWorkspaceApprover({
          workspaceId: m.workspaceId,
          userSubject: input.userSubject,
          approverAddress: input.deactivateAddress,
          intendedActive: false,
        });
      }
      if (
        input.activateAddress &&
        roleAllows(
          m.role as WorkspaceRoleName,
          WorkspacePermissions.APPROVALS_DECIDE,
        )
      ) {
        await this.chainSync.enqueueSetWorkspaceApprover({
          workspaceId: m.workspaceId,
          userSubject: input.userSubject,
          approverAddress: input.activateAddress,
          intendedActive: true,
        });
      }
    }
  }

  private assertUserToken(auth: CurrentAuthContext): void {
    if (auth.method === 'api_key') {
      throw new AppError(
        ErrorCodes.FORBIDDEN,
        'API keys cannot manage personal approval wallets. Call this endpoint with a signed-in user token.',
        403,
      );
    }
  }
}
