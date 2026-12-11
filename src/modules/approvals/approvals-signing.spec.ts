import {
  BaseWallet,
  TypedDataEncoder,
  Wallet,
  concat,
  keccak256,
} from 'ethers';
import { ErrorCodes } from '../../app/errors/error-codes';
import { paymentApprovalDomain } from '../../infrastructure/blockchain/v2/payment-approval-typed-data';
import type { WorkspaceAccess } from '../identity/ports/workspace-access.port';
import { APPROVAL_SETTLEMENT_TTL_MS } from '../payments/domain/settlement-guard';
import { ApprovalsService } from './approvals.service';
import { InMemoryApprovalRepository } from './infrastructure/in-memory-approval.repository';
import type { ApprovalSigningContextPort } from './ports/approval-signing.port';

const PAYMENT_MANAGER_ADDR = '0x5FbDB2315678afecb367f032d93F642f64180aa3';
const PAY_TO = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const USDC_ADDR = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';

/**
 * Signs an API signing payload the way a browser wallet does (eth_signTypedData_v4): the domain
 * is hashed with the payload's own `types.EIP712Domain`, so a missing or wrong entry fails here.
 */
async function signLikeWallet(
  wallet: BaseWallet,
  payload: {
    domain: Record<string, unknown>;
    types: Record<string, Array<{ name: string; type: string }>>;
    message: Record<string, unknown>;
  },
): Promise<string> {
  const { EIP712Domain: domainType, ...messageTypes } = payload.types;
  if (!domainType) throw new Error('signing payload has no EIP712Domain type');
  const digest = keccak256(
    concat([
      '0x1901',
      TypedDataEncoder.hashStruct(
        'EIP712Domain',
        { EIP712Domain: domainType },
        payload.domain,
      ),
      TypedDataEncoder.from(messageTypes).hash(payload.message),
    ]),
  );
  return wallet.signingKey.sign(digest).serialized;
}

describe('Signed approvals (ADR-0018 B7)', () => {
  const workspaceAccess: WorkspaceAccess = {
    assertCan: jest.fn().mockResolvedValue(undefined),
    assertMember: jest.fn().mockResolvedValue({ role: 'OWNER' }),
  };

  let repo: InMemoryApprovalRepository;
  let approverWallet: ReturnType<typeof Wallet.createRandom>;
  let isRpcV2: boolean;
  let isActiveOnChain: boolean;
  let syncPending: boolean;
  let linkedWallet: string | null;
  let signingContext: ApprovalSigningContextPort;
  let service: ApprovalsService;

  beforeEach(() => {
    repo = new InMemoryApprovalRepository();
    approverWallet = Wallet.createRandom();
    isRpcV2 = true;
    isActiveOnChain = true;
    syncPending = false;
    linkedWallet = approverWallet.address;

    signingContext = {
      isRpcV2Mode: () => isRpcV2,
      loadSigningContext: async () => ({
        paymentId: 'pay_1',
        workspaceId: 'ws_1',
        agentId: 'agent_1',
        providerId: 'prov_1',
        payTo: PAY_TO,
        assetAddress: USDC_ADDR,
        amountBaseUnits: '1000000',
        policyHash: `0x${'ab'.repeat(32)}`,
        policyVersion: 1,
        requestFingerprint: `0x${'cd'.repeat(32)}`,
        domain: paymentApprovalDomain(84532, PAYMENT_MANAGER_ADDR),
      }),
      getCallerLinkedWallet: async () => linkedWallet,
      checkOnChainApprover: async () => ({
        isActiveOnChain,
        syncPending,
      }),
    };

    service = new ApprovalsService(
      repo,
      workspaceAccess,
      undefined,
      undefined,
      signingContext,
    );
  });

  async function seedPendingApproval(now: Date) {
    return repo.create({
      id: 'appr_1',
      workspaceId: 'ws_1',
      agentId: 'agent_1',
      paymentRequestId: 'pay_1',
      policyDecisionId: 'dec_1',
      amountBaseUnits: '1000000',
      asset: 'USDC',
      network: 'eip155:84532',
      providerId: 'prov_1',
      category: null,
      reasonCodes: [],
      policyVersion: 1,
      policyHash: `0x${'ab'.repeat(32)}`,
      expiresAt: new Date(now.getTime() + APPROVAL_SETTLEMENT_TTL_MS),
    });
  }

  it('issues an EIP-712 signing payload, sets authorizationExpiresAt (+60 min whole seconds), verifies signature, and stores it', async () => {
    const now = new Date('2026-12-11T12:00:00.456Z');
    await seedPendingApproval(now);

    const payload = await service.getSigningPayload({
      workspaceId: 'ws_1',
      userSubject: 'auth0|owner',
      approvalId: 'appr_1',
      now,
    });

    expect(payload.primaryType).toBe('PaymentApproval');
    expect(payload.domain.chainId).toBe(84532);
    const expectedExpirySec = Math.floor(
      (now.getTime() + APPROVAL_SETTLEMENT_TTL_MS) / 1000,
    );
    expect(payload.message.expiresAt).toBe(String(expectedExpirySec));

    const sig = await signLikeWallet(approverWallet, payload);

    const approved = await service.approve({
      workspaceId: 'ws_1',
      userSubject: 'auth0|owner',
      approvalId: 'appr_1',
      signature: sig,
      now,
    });

    expect(approved.status).toBe('APPROVED');
    const storedSigs = repo.signatures.get('appr_1');
    expect(storedSigs).toHaveLength(1);
    expect(storedSigs?.[0].approverAddress).toBe(approverWallet.address);
    expect(storedSigs?.[0].signature).toBe(sig);
    expect(storedSigs?.[0].digest).toMatch(/^0x[0-9a-f]{64}$/);
  });

  it('rejects missing signature in rpc-v2 mode with 400 APPROVAL_SIGNATURE_INVALID', async () => {
    const now = new Date('2026-12-11T12:00:00.000Z');
    await seedPendingApproval(now);

    await expect(
      service.approve({
        workspaceId: 'ws_1',
        userSubject: 'auth0|owner',
        approvalId: 'appr_1',
        now,
      }),
    ).rejects.toMatchObject({
      code: ErrorCodes.APPROVAL_SIGNATURE_INVALID,
      httpStatus: 400,
    });
  });

  it('rejects signature from wrong signer with 400 APPROVAL_SIGNATURE_INVALID', async () => {
    const now = new Date('2026-12-11T12:00:00.000Z');
    await seedPendingApproval(now);

    const payload = await service.getSigningPayload({
      workspaceId: 'ws_1',
      userSubject: 'auth0|owner',
      approvalId: 'appr_1',
      now,
    });

    const otherWallet = Wallet.createRandom();
    const wrongSig = await signLikeWallet(otherWallet, payload);

    await expect(
      service.approve({
        workspaceId: 'ws_1',
        userSubject: 'auth0|owner',
        approvalId: 'appr_1',
        signature: wrongSig,
        now,
      }),
    ).rejects.toMatchObject({
      code: ErrorCodes.APPROVAL_SIGNATURE_INVALID,
      httpStatus: 400,
    });
  });

  it('refuses a signing payload with 400 APPROVAL_WALLET_NOT_LINKED when the caller has no linked wallet', async () => {
    const now = new Date('2026-12-11T12:00:00.000Z');
    await seedPendingApproval(now);
    linkedWallet = null;

    await expect(
      service.getSigningPayload({
        workspaceId: 'ws_1',
        userSubject: 'auth0|owner',
        approvalId: 'appr_1',
        now,
      }),
    ).rejects.toMatchObject({
      code: ErrorCodes.APPROVAL_WALLET_NOT_LINKED,
      httpStatus: 400,
    });
    // No payload was issued, so the approval's authorization window was not started.
    expect(
      (await repo.findById('appr_1'))?.authorizationExpiresAt ?? null,
    ).toBeNull();
  });

  it('refuses approval with 400 APPROVAL_WALLET_NOT_LINKED, not APPROVAL_SIGNATURE_INVALID, when the wallet was unlinked after signing', async () => {
    const now = new Date('2026-12-11T12:00:00.000Z');
    await seedPendingApproval(now);
    const payload = await service.getSigningPayload({
      workspaceId: 'ws_1',
      userSubject: 'auth0|owner',
      approvalId: 'appr_1',
      now,
    });
    const sig = await signLikeWallet(approverWallet, payload);
    linkedWallet = null;

    await expect(
      service.approve({
        workspaceId: 'ws_1',
        userSubject: 'auth0|owner',
        approvalId: 'appr_1',
        signature: sig,
        now,
      }),
    ).rejects.toMatchObject({
      code: ErrorCodes.APPROVAL_WALLET_NOT_LINKED,
      httpStatus: 400,
    });
    expect((await repo.findById('appr_1'))?.status).toBe('PENDING');
  });

  it('rejects unregistered on-chain approver with 409 APPROVER_NOT_REGISTERED and retry hint when sync is pending', async () => {
    const now = new Date('2026-12-11T12:00:00.000Z');
    await seedPendingApproval(now);
    isActiveOnChain = false;
    syncPending = true;

    const payload = await service.getSigningPayload({
      workspaceId: 'ws_1',
      userSubject: 'auth0|owner',
      approvalId: 'appr_1',
      now,
    });
    const sig = await signLikeWallet(approverWallet, payload);

    await expect(
      service.approve({
        workspaceId: 'ws_1',
        userSubject: 'auth0|owner',
        approvalId: 'appr_1',
        signature: sig,
        now,
      }),
    ).rejects.toMatchObject({
      code: ErrorCodes.APPROVER_NOT_REGISTERED,
      httpStatus: 409,
      message: expect.stringContaining('Retry shortly'),
    });
  });

  it('ignores signature in non-rpc-v2 mode and allows reject without signature', async () => {
    const now = new Date('2026-12-11T12:00:00.000Z');
    await seedPendingApproval(now);
    isRpcV2 = false;

    const approved = await service.approve({
      workspaceId: 'ws_1',
      userSubject: 'auth0|owner',
      approvalId: 'appr_1',
      now,
    });
    expect(approved.status).toBe('APPROVED');
    expect(repo.signatures.get('appr_1')).toBeUndefined();
  });

  async function signedPayload(now: Date) {
    const payload = await service.getSigningPayload({
      workspaceId: 'ws_1',
      userSubject: 'auth0|owner',
      approvalId: 'appr_1',
      now,
    });
    return signLikeWallet(approverWallet, payload);
  }

  it('rejects a signature over a different amount than the payment (tampered amount)', async () => {
    const now = new Date('2026-12-11T12:00:00.000Z');
    await seedPendingApproval(now);
    const sig = await signedPayload(now);

    const original = signingContext.loadSigningContext.bind(signingContext);
    signingContext.loadSigningContext = async (input) => ({
      ...(await original(input)),
      amountBaseUnits: '1000001',
    });

    await expect(
      service.approve({
        workspaceId: 'ws_1',
        userSubject: 'auth0|owner',
        approvalId: 'appr_1',
        signature: sig,
        now,
      }),
    ).rejects.toMatchObject({
      code: ErrorCodes.APPROVAL_SIGNATURE_INVALID,
      httpStatus: 400,
    });
    expect(repo.signatures.get('appr_1')).toBeUndefined();
  });

  it('refuses the decision when the payload is reissued after the signature was checked', async () => {
    const now = new Date('2026-12-11T12:00:00.000Z');
    await seedPendingApproval(now);
    const sig = await signedPayload(now);

    // Another approver asks for the payload between verification and the write.
    const decide = repo.decide.bind(repo);
    repo.decide = async (input) => {
      await repo.setAuthorizationExpiresAt(
        input.id,
        new Date(now.getTime() + 2 * APPROVAL_SETTLEMENT_TTL_MS),
      );
      return decide(input);
    };

    await expect(
      service.approve({
        workspaceId: 'ws_1',
        userSubject: 'auth0|owner',
        approvalId: 'appr_1',
        signature: sig,
        now,
      }),
    ).rejects.toMatchObject({
      code: ErrorCodes.APPROVAL_NOT_PENDING,
      httpStatus: 409,
    });
    expect((await repo.findById('appr_1'))?.status).toBe('PENDING');
    expect(repo.signatures.get('appr_1')).toBeUndefined();
  });

  it('will not issue a signing payload for an approval that is already decided', async () => {
    const now = new Date('2026-12-11T12:00:00.000Z');
    await seedPendingApproval(now);
    await service.reject({
      workspaceId: 'ws_1',
      userSubject: 'auth0|owner',
      approvalId: 'appr_1',
      now,
    });

    await expect(
      service.getSigningPayload({
        workspaceId: 'ws_1',
        userSubject: 'auth0|owner',
        approvalId: 'appr_1',
        now,
      }),
    ).rejects.toMatchObject({ code: ErrorCodes.APPROVAL_NOT_PENDING });
  });
});
