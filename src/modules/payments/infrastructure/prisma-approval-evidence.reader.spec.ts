import type { ConfigService } from '@nestjs/config';
import { Wallet } from 'ethers';
import { ErrorCodes } from '../../../app/errors/error-codes';
import { InMemoryApprovalRepository } from '../../approvals/infrastructure/in-memory-approval.repository';
import { InMemoryWorkspaceAccess } from '../../identity/in-memory-workspace-access';
import { InMemoryWalletRepository } from '../../wallets/infrastructure/in-memory-wallet.repository';
import { PrismaApprovalEvidenceReader } from './prisma-approval-evidence.reader';

const NOW = new Date('2026-12-11T12:00:00.000Z');
const EXPIRES = new Date(NOW.getTime() + 30 * 60 * 1000);
const SUBJECT = 'auth0|approver';

describe('PrismaApprovalEvidenceReader (REVIEW settlement re-check)', () => {
  let approvals: InMemoryApprovalRepository;
  let wallets: InMemoryWalletRepository;
  let access: InMemoryWorkspaceAccess;
  let mode: string;
  let reader: PrismaApprovalEvidenceReader;
  const signer = Wallet.createRandom();

  beforeEach(async () => {
    approvals = new InMemoryApprovalRepository();
    wallets = new InMemoryWalletRepository();
    access = new InMemoryWorkspaceAccess();
    mode = 'rpc-v2';
    const config = {
      get: (key: string) => (key === 'PAYMENT_MANAGER_MODE' ? mode : undefined),
    } as unknown as ConfigService;
    reader = new PrismaApprovalEvidenceReader(
      config,
      approvals,
      wallets,
      access,
    );

    await approvals.create({
      id: 'appr_1',
      workspaceId: 'ws_1',
      agentId: 'agent_1',
      paymentRequestId: 'pay_1',
      policyDecisionId: 'dec_1',
      amountBaseUnits: '1000',
      asset: 'USDC',
      network: 'eip155:84532',
      providerId: 'svc_1',
      category: null,
      reasonCodes: [],
      policyVersion: 1,
      policyHash: `0x${'ab'.repeat(32)}`,
      expiresAt: EXPIRES,
    });
    await approvals.setAuthorizationExpiresAt('appr_1', EXPIRES);
    await approvals.decide({
      id: 'appr_1',
      status: 'APPROVED',
      decidedBySubject: SUBJECT,
      decidedAt: NOW,
      decisionNote: null,
      signature: {
        approverAddress: signer.address,
        signature: '0xsig',
        digest: `0x${'00'.repeat(32)}`,
      },
      signedAuthorizationExpiresAt: EXPIRES,
    });
    await wallets.upsertUserWallet({
      userSubject: SUBJECT,
      address: signer.address,
    });
    access.seed({ workspaceId: 'ws_1', userSubject: SUBJECT, role: 'ADMIN' });
  });

  const load = (overrides: { workspaceId?: string; now?: Date } = {}) =>
    reader.loadVerifiedReviewEvidence({
      workspaceId: overrides.workspaceId ?? 'ws_1',
      approvalId: 'appr_1',
      now: overrides.now ?? NOW,
    });

  it('returns the stored expiry and signatures while the signer may still approve', async () => {
    await expect(load()).resolves.toEqual({
      authorizationExpiresAt: EXPIRES,
      approvals: [{ approver: signer.address, signature: '0xsig' }],
    });
  });

  it('is off outside rpc-v2', async () => {
    mode = 'inprocess';
    await expect(load()).resolves.toBeNull();
  });

  it('refuses once the signing payload has expired (DECISION_STALE)', async () => {
    await expect(load({ now: EXPIRES })).rejects.toMatchObject({
      code: ErrorCodes.PAYMENT_SETTLEMENT_DENIED,
      message: expect.stringContaining('DECISION_STALE'),
    });
  });

  it('refuses when the signer unlinked the wallet after signing', async () => {
    await wallets.deleteByUserSubject(SUBJECT);
    await expect(load()).rejects.toMatchObject({
      code: ErrorCodes.PAYMENT_SETTLEMENT_DENIED,
      message: expect.stringContaining('no longer linked'),
    });
  });

  it('refuses when the signer lost approvals:decide after signing', async () => {
    access.clear();
    access.seed({
      workspaceId: 'ws_1',
      userSubject: SUBJECT,
      role: 'DEVELOPER',
    });
    await expect(load()).rejects.toMatchObject({
      code: ErrorCodes.PAYMENT_SETTLEMENT_DENIED,
      message: expect.stringContaining('approvals:decide'),
    });
  });

  it("refuses another workspace's approval", async () => {
    await expect(load({ workspaceId: 'ws_2' })).rejects.toMatchObject({
      code: ErrorCodes.PAYMENT_SETTLEMENT_DENIED,
    });
  });
});
