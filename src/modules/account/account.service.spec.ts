jest.mock('../../infrastructure/database/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';
import type { AccountProfileReader } from '../identity/ports/account-profile.port';
import type { MembershipsService } from '../memberships/memberships.service';
import type { WalletsService } from '../wallets/wallets.service';
import { AccountService } from './account.service';

describe('AccountService.status', () => {
  const read = jest.fn<
    ReturnType<AccountProfileReader['read']>,
    Parameters<AccountProfileReader['read']>
  >();
  const listMyWorkspaces = jest.fn();
  const getLinkedWallet = jest.fn();
  const service = new AccountService(
    { read },
    { listMyWorkspaces } as unknown as MembershipsService,
    { getLinkedWallet } as unknown as WalletsService,
  );
  const userAuth = { method: 'user_token' as const, bearerToken: 'at-1' };

  beforeEach(() => {
    read.mockReset();
    listMyWorkspaces.mockReset();
    getLinkedWallet.mockReset();
    listMyWorkspaces.mockResolvedValue([]);
    getLinkedWallet.mockResolvedValue(null);
  });

  it('trusts a verified email already in the token without asking the IdP', async () => {
    listMyWorkspaces.mockResolvedValue([
      { id: 'ws-1', name: 'Acme', role: 'VIEWER' },
    ]);

    const status = await service.status({
      claims: { subject: 'auth0|1', email: 'a@x.com' },
      auth: userAuth,
    });

    expect(read).not.toHaveBeenCalled();
    expect(listMyWorkspaces).toHaveBeenCalledWith({
      userSubject: 'auth0|1',
      email: 'a@x.com',
    });
    expect(status).toEqual({
      subject: 'auth0|1',
      email: 'a@x.com',
      emailVerified: true,
      workspaces: [{ id: 'ws-1', name: 'Acme', role: 'VIEWER' }],
      wallet: null,
    });
  });

  it('asks the IdP when the token has no verified email, and binds a newly verified one', async () => {
    read.mockResolvedValue({ email: 'a@x.com', emailVerified: true });

    const status = await service.status({
      claims: { subject: 'auth0|1' },
      auth: userAuth,
    });

    expect(read).toHaveBeenCalledWith({
      subject: 'auth0|1',
      bearerToken: 'at-1',
    });
    expect(listMyWorkspaces).toHaveBeenCalledWith({
      userSubject: 'auth0|1',
      email: 'a@x.com',
    });
    expect(status.emailVerified).toBe(true);
  });

  it('never binds invites to an unverified email', async () => {
    read.mockResolvedValue({ email: 'a@x.com', emailVerified: false });

    const status = await service.status({
      claims: { subject: 'auth0|1' },
      auth: userAuth,
    });

    expect(listMyWorkspaces).toHaveBeenCalledWith({
      userSubject: 'auth0|1',
      email: undefined,
    });
    expect(status).toMatchObject({ email: 'a@x.com', emailVerified: false });
  });

  it('rejects API keys with 403 before reaching the IdP', async () => {
    const error = await service
      .status({
        claims: { subject: 'creator-1' },
        auth: { method: 'api_key', bearerToken: 'agk_live_x' },
      })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({
      code: ErrorCodes.FORBIDDEN,
      httpStatus: 403,
    });
    expect(read).not.toHaveBeenCalled();
    expect(listMyWorkspaces).not.toHaveBeenCalled();
  });

  it('passes an IdP outage through instead of reporting "not verified"', async () => {
    read.mockRejectedValue(
      new AppError(ErrorCodes.IDENTITY_PROVIDER_UNAVAILABLE, 'down', 503),
    );

    await expect(
      service.status({ claims: { subject: 'auth0|1' }, auth: userAuth }),
    ).rejects.toMatchObject({
      code: ErrorCodes.IDENTITY_PROVIDER_UNAVAILABLE,
      httpStatus: 503,
    });
    expect(listMyWorkspaces).not.toHaveBeenCalled();
  });
});
