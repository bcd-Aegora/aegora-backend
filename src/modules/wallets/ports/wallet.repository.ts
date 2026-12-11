export type ApproverStatus = 'none' | 'pending' | 'active' | 'failed';

export type UserWalletRecord = {
  id: string;
  userSubject: string;
  address: string;
  linkedAt: Date;
  updatedAt: Date;
};

export type WalletLinkChallengeRecord = {
  id: string;
  userSubject: string;
  expectedAddress: string | null;
  nonce: string;
  message: string;
  expiresAt: Date;
  usedAt: Date | null;
  createdAt: Date;
};

export const WALLET_REPOSITORY = Symbol('WALLET_REPOSITORY');

export interface WalletRepository {
  createChallenge(input: {
    userSubject: string;
    expectedAddress: string | null;
    nonce: string;
    message: string;
    expiresAt: Date;
  }): Promise<WalletLinkChallengeRecord>;

  findChallengeByNonce(
    nonce: string,
  ): Promise<WalletLinkChallengeRecord | null>;

  findLatestChallengeForUser(
    userSubject: string,
  ): Promise<WalletLinkChallengeRecord | null>;

  markChallengeUsed(id: string, usedAt: Date): Promise<boolean>;

  findByUserSubject(userSubject: string): Promise<UserWalletRecord | null>;

  findByAddress(address: string): Promise<UserWalletRecord | null>;

  upsertUserWallet(input: { userSubject: string; address: string }): Promise<{
    wallet: UserWalletRecord;
    previousAddress: string | null;
  }>;

  deleteByUserSubject(userSubject: string): Promise<UserWalletRecord | null>;

  listUserWorkspaceRoles?(
    userSubject: string,
  ): Promise<Array<{ workspaceId: string; role: string }>>;
}

export const APPROVER_STATUS_READER = Symbol('APPROVER_STATUS_READER');

export interface ApproverStatusReader {
  getApproverStatus(input: {
    userSubject: string;
    address: string;
  }): Promise<ApproverStatus>;
}
