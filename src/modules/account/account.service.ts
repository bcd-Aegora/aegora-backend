import { Inject, Injectable } from '@nestjs/common';
import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';
import type { AccessTokenClaims } from '../identity/access-token-claims';
import type { CurrentAuthContext } from '../identity/current-auth';
import {
  ACCOUNT_PROFILE_READER,
  type AccountProfile,
  type AccountProfileReader,
} from '../identity/ports/account-profile.port';
import {
  MembershipsService,
  type WorkspaceSummary,
} from '../memberships/memberships.service';
import {
  WalletsService,
  type LinkedWalletSummary,
} from '../wallets/wallets.service';

export type AccountStatus = {
  subject: string;
  email: string | null;
  emailVerified: boolean;
  workspaces: WorkspaceSummary[];
  wallet: LinkedWalletSummary | null;
};

@Injectable()
export class AccountService {
  constructor(
    @Inject(ACCOUNT_PROFILE_READER)
    private readonly profiles: AccountProfileReader,
    private readonly memberships: MembershipsService,
    private readonly wallets: WalletsService,
  ) {}

  /**
   * The signed-in person's latest account status.
   *
   * A verified email already in the access token is trusted as is. Otherwise
   * the IdP is asked, because the token's `email_verified` is frozen at sign-in
   * and the person may have verified since. A newly verified email binds any
   * pending invites, so the invited workspace is listed in this same response.
   */
  async status(input: {
    claims: AccessTokenClaims;
    auth: CurrentAuthContext;
  }): Promise<AccountStatus> {
    if (input.auth.method === 'api_key') {
      throw new AppError(
        ErrorCodes.FORBIDDEN,
        'API keys have no account status. Call this endpoint with a signed-in user token.',
        403,
      );
    }

    const profile: AccountProfile = input.claims.email
      ? { email: input.claims.email, emailVerified: true }
      : await this.profiles.read({
          subject: input.claims.subject,
          bearerToken: input.auth.bearerToken,
        });

    const [workspaces, wallet] = await Promise.all([
      this.memberships.listMyWorkspaces({
        userSubject: input.claims.subject,
        // Only an IdP-verified address may bind an invite.
        email:
          profile.emailVerified && profile.email ? profile.email : undefined,
      }),
      this.wallets.getLinkedWallet(input.claims.subject),
    ]);

    return {
      subject: input.claims.subject,
      email: profile.email,
      emailVerified: profile.emailVerified,
      workspaces,
      wallet,
    };
  }
}
