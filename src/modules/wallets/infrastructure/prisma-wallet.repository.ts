import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import type {
  UserWalletRecord,
  WalletLinkChallengeRecord,
  WalletRepository,
} from '../ports/wallet.repository';

@Injectable()
export class PrismaWalletRepository implements WalletRepository {
  constructor(private readonly prisma: PrismaService) {}

  async createChallenge(input: {
    userSubject: string;
    expectedAddress: string | null;
    nonce: string;
    message: string;
    expiresAt: Date;
  }): Promise<WalletLinkChallengeRecord> {
    return this.prisma.walletLinkChallenge.create({
      data: {
        userSubject: input.userSubject,
        expectedAddress: input.expectedAddress,
        nonce: input.nonce,
        message: input.message,
        expiresAt: input.expiresAt,
      },
    });
  }

  async findChallengeByNonce(
    nonce: string,
  ): Promise<WalletLinkChallengeRecord | null> {
    return this.prisma.walletLinkChallenge.findUnique({
      where: { nonce },
    });
  }

  async findLatestChallengeForUser(
    userSubject: string,
  ): Promise<WalletLinkChallengeRecord | null> {
    return this.prisma.walletLinkChallenge.findFirst({
      where: { userSubject },
      orderBy: { createdAt: 'desc' },
    });
  }

  async markChallengeUsed(id: string, usedAt: Date): Promise<boolean> {
    const result = await this.prisma.walletLinkChallenge.updateMany({
      where: { id, usedAt: null },
      data: { usedAt },
    });
    return result.count === 1;
  }

  async findByUserSubject(
    userSubject: string,
  ): Promise<UserWalletRecord | null> {
    return this.prisma.userWallet.findUnique({
      where: { userSubject },
    });
  }

  async findByAddress(address: string): Promise<UserWalletRecord | null> {
    return this.prisma.userWallet.findUnique({
      where: { address },
    });
  }

  async listUserWorkspaceRoles(
    userSubject: string,
  ): Promise<Array<{ workspaceId: string; role: string }>> {
    const rows = await this.prisma.workspaceMembership.findMany({
      where: { userSubject },
      select: { workspaceId: true, role: true },
    });
    return rows.map((row) => ({
      workspaceId: row.workspaceId,
      role: row.role,
    }));
  }

  async upsertUserWallet(input: {
    userSubject: string;
    address: string;
  }): Promise<{ wallet: UserWalletRecord; previousAddress: string | null }> {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.userWallet.findUnique({
        where: { userSubject: input.userSubject },
      });
      const wallet = existing
        ? await tx.userWallet.update({
            where: { userSubject: input.userSubject },
            data: { address: input.address, linkedAt: new Date() },
          })
        : await tx.userWallet.create({
            data: {
              userSubject: input.userSubject,
              address: input.address,
            },
          });
      return {
        wallet,
        previousAddress: existing ? existing.address : null,
      };
    });
  }

  async deleteByUserSubject(
    userSubject: string,
  ): Promise<UserWalletRecord | null> {
    const existing = await this.prisma.userWallet.findUnique({
      where: { userSubject },
    });
    if (!existing) {
      return null;
    }
    await this.prisma.userWallet.delete({
      where: { userSubject },
    });
    return existing;
  }
}
