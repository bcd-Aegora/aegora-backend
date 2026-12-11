import { randomUUID } from 'node:crypto';
import type {
  UserWalletRecord,
  WalletLinkChallengeRecord,
  WalletRepository,
} from '../ports/wallet.repository';

export class InMemoryWalletRepository implements WalletRepository {
  private readonly challenges: WalletLinkChallengeRecord[] = [];
  private readonly walletsBySubject = new Map<string, UserWalletRecord>();

  async createChallenge(input: {
    userSubject: string;
    expectedAddress: string | null;
    nonce: string;
    message: string;
    expiresAt: Date;
  }): Promise<WalletLinkChallengeRecord> {
    const record: WalletLinkChallengeRecord = {
      id: randomUUID(),
      userSubject: input.userSubject,
      expectedAddress: input.expectedAddress,
      nonce: input.nonce,
      message: input.message,
      expiresAt: input.expiresAt,
      usedAt: null,
      createdAt: new Date(),
    };
    this.challenges.push(record);
    return record;
  }

  async findChallengeByNonce(
    nonce: string,
  ): Promise<WalletLinkChallengeRecord | null> {
    return this.challenges.find((c) => c.nonce === nonce) ?? null;
  }

  async findLatestChallengeForUser(
    userSubject: string,
  ): Promise<WalletLinkChallengeRecord | null> {
    for (let i = this.challenges.length - 1; i >= 0; i -= 1) {
      if (this.challenges[i].userSubject === userSubject) {
        return this.challenges[i];
      }
    }
    return null;
  }

  async markChallengeUsed(id: string, usedAt: Date): Promise<boolean> {
    const record = this.challenges.find((c) => c.id === id);
    if (!record || record.usedAt !== null) {
      return false;
    }
    record.usedAt = usedAt;
    return true;
  }

  async findByUserSubject(
    userSubject: string,
  ): Promise<UserWalletRecord | null> {
    return this.walletsBySubject.get(userSubject) ?? null;
  }

  async findByAddress(address: string): Promise<UserWalletRecord | null> {
    for (const wallet of this.walletsBySubject.values()) {
      if (wallet.address === address) {
        return wallet;
      }
    }
    return null;
  }

  async upsertUserWallet(input: {
    userSubject: string;
    address: string;
  }): Promise<{ wallet: UserWalletRecord; previousAddress: string | null }> {
    const existing = this.walletsBySubject.get(input.userSubject) ?? null;
    const now = new Date();
    const wallet: UserWalletRecord = existing
      ? {
          ...existing,
          address: input.address,
          linkedAt: now,
          updatedAt: now,
        }
      : {
          id: randomUUID(),
          userSubject: input.userSubject,
          address: input.address,
          linkedAt: now,
          updatedAt: now,
        };
    this.walletsBySubject.set(input.userSubject, wallet);
    return {
      wallet,
      previousAddress: existing ? existing.address : null,
    };
  }

  async deleteByUserSubject(
    userSubject: string,
  ): Promise<UserWalletRecord | null> {
    const existing = this.walletsBySubject.get(userSubject) ?? null;
    if (!existing) {
      return null;
    }
    this.walletsBySubject.delete(userSubject);
    return existing;
  }
}
