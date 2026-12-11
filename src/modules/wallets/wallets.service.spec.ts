import { Wallet } from 'ethers';
import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';
import { InMemoryWalletRepository } from './infrastructure/in-memory-wallet.repository';
import { WALLET_CHALLENGE_TTL_MS, WalletsService } from './wallets.service';

describe('WalletsService', () => {
  const userAuth = { method: 'user_token' as const, bearerToken: 'at-1' };
  const apiKeyAuth = { method: 'api_key' as const, bearerToken: 'agk_live_x' };

  let repo: InMemoryWalletRepository;
  let service: WalletsService;

  beforeEach(() => {
    repo = new InMemoryWalletRepository();
    service = new WalletsService(repo);
  });

  it('links a wallet after verifying an EIP-4361 personal_sign challenge', async () => {
    const signer = Wallet.createRandom();
    const challenge = await service.createChallenge({
      userSubject: 'auth0|owner-1',
      auth: userAuth,
      address: signer.address.toLowerCase(),
    });

    expect(challenge.message).toContain(signer.address);
    expect(challenge.message).toContain(`Nonce: ${challenge.nonce}`);

    const signature = await signer.signMessage(challenge.message);
    const linked = await service.linkWallet({
      userSubject: 'auth0|owner-1',
      auth: userAuth,
      signature,
    });

    expect(linked).toEqual({
      address: signer.address,
      approverStatus: 'none',
    });

    expect(await service.getLinkedWallet('auth0|owner-1')).toEqual({
      address: signer.address,
      approverStatus: 'none',
    });
  });

  it('rejects an expired nonce', async () => {
    const signer = Wallet.createRandom();
    const issuedAt = new Date('2026-12-11T10:00:00.000Z');
    const challenge = await service.createChallenge({
      userSubject: 'auth0|owner-1',
      auth: userAuth,
      address: signer.address,
      now: issuedAt,
    });

    const signature = await signer.signMessage(challenge.message);
    const afterExpiry = new Date(
      issuedAt.getTime() + WALLET_CHALLENGE_TTL_MS + 1000,
    );

    await expect(
      service.linkWallet({
        userSubject: 'auth0|owner-1',
        auth: userAuth,
        signature,
        now: afterExpiry,
      }),
    ).rejects.toMatchObject({
      code: ErrorCodes.WALLET_CHALLENGE_EXPIRED,
      httpStatus: 400,
    });
  });

  it('rejects a reused nonce', async () => {
    const signer = Wallet.createRandom();
    const challenge = await service.createChallenge({
      userSubject: 'auth0|owner-1',
      auth: userAuth,
      address: signer.address,
    });
    const signature = await signer.signMessage(challenge.message);

    await service.linkWallet({
      userSubject: 'auth0|owner-1',
      auth: userAuth,
      signature,
    });

    await expect(
      service.linkWallet({
        userSubject: 'auth0|owner-1',
        auth: userAuth,
        signature,
      }),
    ).rejects.toMatchObject({
      code: ErrorCodes.WALLET_CHALLENGE_USED,
      httpStatus: 400,
    });
  });

  it('rejects an address already linked to another user', async () => {
    const signer = Wallet.createRandom();

    const c1 = await service.createChallenge({
      userSubject: 'auth0|user-1',
      auth: userAuth,
      address: signer.address,
    });
    await service.linkWallet({
      userSubject: 'auth0|user-1',
      auth: userAuth,
      signature: await signer.signMessage(c1.message),
    });

    const c2 = await service.createChallenge({
      userSubject: 'auth0|user-2',
      auth: userAuth,
      address: signer.address,
    });
    await expect(
      service.linkWallet({
        userSubject: 'auth0|user-2',
        auth: userAuth,
        signature: await signer.signMessage(c2.message),
      }),
    ).rejects.toMatchObject({
      code: ErrorCodes.WALLET_ADDRESS_ALREADY_LINKED,
      httpStatus: 409,
    });
  });

  it('rejects a signature from the wrong signer', async () => {
    const expected = Wallet.createRandom();
    const other = Wallet.createRandom();

    const challenge = await service.createChallenge({
      userSubject: 'auth0|owner-1',
      auth: userAuth,
      address: expected.address,
    });
    const wrongSignature = await other.signMessage(challenge.message);

    await expect(
      service.linkWallet({
        userSubject: 'auth0|owner-1',
        auth: userAuth,
        signature: wrongSignature,
      }),
    ).rejects.toMatchObject({
      code: ErrorCodes.WALLET_SIGNATURE_INVALID,
      httpStatus: 400,
    });
  });

  it('allows replacing an existing linked wallet', async () => {
    const first = Wallet.createRandom();
    const second = Wallet.createRandom();

    const c1 = await service.createChallenge({
      userSubject: 'auth0|owner-1',
      auth: userAuth,
      address: first.address,
    });
    await service.linkWallet({
      userSubject: 'auth0|owner-1',
      auth: userAuth,
      signature: await first.signMessage(c1.message),
    });

    const c2 = await service.createChallenge({
      userSubject: 'auth0|owner-1',
      auth: userAuth,
      address: second.address,
    });
    const replaced = await service.linkWallet({
      userSubject: 'auth0|owner-1',
      auth: userAuth,
      signature: await second.signMessage(c2.message),
    });

    expect(replaced.address).toBe(second.address);
    expect(await repo.findByAddress(first.address)).toBeNull();
    expect(await repo.findByAddress(second.address)).not.toBeNull();
  });

  it('allows unlinking a wallet and is idempotent when none is linked', async () => {
    const signer = Wallet.createRandom();
    const challenge = await service.createChallenge({
      userSubject: 'auth0|owner-1',
      auth: userAuth,
      address: signer.address,
    });
    await service.linkWallet({
      userSubject: 'auth0|owner-1',
      auth: userAuth,
      signature: await signer.signMessage(challenge.message),
    });

    expect(
      await service.unlinkWallet({
        userSubject: 'auth0|owner-1',
        auth: userAuth,
      }),
    ).toEqual({ unlinked: true });

    expect(await service.getLinkedWallet('auth0|owner-1')).toBeNull();

    expect(
      await service.unlinkWallet({
        userSubject: 'auth0|owner-1',
        auth: userAuth,
      }),
    ).toEqual({ unlinked: false });
  });

  it('rejects API keys with 403', async () => {
    const error = await service
      .createChallenge({
        userSubject: 'creator-1',
        auth: apiKeyAuth,
      })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({
      code: ErrorCodes.FORBIDDEN,
      httpStatus: 403,
    });
  });
});
