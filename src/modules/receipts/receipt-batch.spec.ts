import type { ConfigService } from '@nestjs/config';
import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';
import { ChainUncertainError } from '../../infrastructure/blockchain/chain.errors';
import type { EvidenceRegistryV2Adapter } from '../../infrastructure/blockchain/v2/evidence-registry-v2.adapter';
import { InMemoryWorkspaceAccess } from '../identity/in-memory-workspace-access';
import { Decisions } from '../policies/domain/decision';
import { ReceiptAnchorStatuses } from './domain/receipt-anchor-status';
import { InMemoryReceiptRepository } from './infrastructure/in-memory-receipt.repository';
import { RpcEvidenceAnchorV2Adapter } from './infrastructure/rpc-evidence-anchor-v2.adapter';
import { ReceiptsService } from './receipts.service';

describe('receipt batch anchoring', () => {
  const workspaceId = 'ws_1';
  const owner = 'owner';
  const developer = 'developer';

  let receipts: InMemoryReceiptRepository;
  let anchoredRoots: string[];
  let failure: Error | null;
  let service: ReceiptsService;

  beforeEach(() => {
    receipts = new InMemoryReceiptRepository();
    anchoredRoots = [];
    failure = null;
    const access = new InMemoryWorkspaceAccess();
    access.seed({ workspaceId, userSubject: owner, role: 'OWNER' });
    access.seed({ workspaceId, userSubject: developer, role: 'DEVELOPER' });

    const env: Record<string, string> = {
      EVIDENCE_ANCHOR_MODE: 'rpc-v2-batch',
    };
    const anchor = new RpcEvidenceAnchorV2Adapter({
      get: (key: string) => env[key],
    } as unknown as ConfigService);
    anchor.useAdapter({
      anchorBatch: async (input: { merkleRoot: string }) => {
        if (failure) throw failure;
        anchoredRoots.push(input.merkleRoot);
        return { txHash: '0xfeed', blockNumber: 1, alreadyDone: false };
      },
      verifyReceiptProof: async () => true,
    } as unknown as EvidenceRegistryV2Adapter);

    service = new ReceiptsService(receipts, access, anchor);
  });

  function issue(n: number) {
    return service.issue({
      workspaceId,
      agentId: 'agt_1',
      paymentRequestId: `prq_${n}`,
      transactionId: `tx_${n}`,
      requestFingerprint: `fp_${n}`,
      policyVersion: 1,
      policyHash: 'ph',
      decision: Decisions.ALLOW,
      reasonCodes: [],
      approvalId: null,
      settlementReference: null,
      amountBaseUnits: '1000',
      asset: 'USDC',
      network: 'eip155:84532',
      providerId: 'prov_1',
      correlationId: null,
    });
  }

  it('holds new receipts until a batch is anchored', async () => {
    const receipt = await issue(1);

    expect(receipt.anchorStatus).toBe(ReceiptAnchorStatuses.UNANCHORED);
    expect(anchoredRoots).toHaveLength(0);
  });

  it('writes one root for all pending receipts and can prove each one', async () => {
    const issued = [await issue(1), await issue(2), await issue(3)];

    const summary = await service.anchorPending(workspaceId, owner);

    expect(summary.status).toBe(ReceiptAnchorStatuses.ANCHORED);
    expect(summary.count).toBe(3);
    expect(anchoredRoots).toEqual([summary.merkleRoot]);
    for (const receipt of issued) {
      const proof = await service.getProof(workspaceId, owner, receipt.id);
      expect(proof.merkleRoot).toBe(summary.merkleRoot);
      expect(proof.leafCount).toBe(3);
      expect(proof.proof.length).toBeGreaterThan(0);
      expect(proof.verifiedOnChain).toBe(true);
      expect(proof.reference).toBe('0xfeed');
    }
  });

  it('does not anchor the same receipt twice', async () => {
    await issue(1);
    await service.anchorPending(workspaceId, owner);

    const again = await service.anchorPending(workspaceId, owner);

    expect(again.status).toBe('NOTHING_PENDING');
    expect(anchoredRoots).toHaveLength(1);
  });

  it('keeps receipts retryable when the chain outcome is unknown', async () => {
    const receipt = await issue(1);
    failure = new ChainUncertainError('timeout', `0x${'f'.repeat(64)}`);

    const failed = await service.anchorPending(workspaceId, owner);
    expect(failed.status).toBe(ReceiptAnchorStatuses.FAILED);
    expect(failed.detail).toMatch(/^UNCERTAIN: /);
    await expect(
      service.getProof(workspaceId, owner, receipt.id),
    ).rejects.toMatchObject({ code: ErrorCodes.RECEIPT_PROOF_NOT_AVAILABLE });

    failure = null;
    const retried = await service.anchorPending(workspaceId, owner);
    expect(retried.status).toBe(ReceiptAnchorStatuses.ANCHORED);
    expect(retried.count).toBe(1);
  });

  it('refuses a member without chain-sync:manage', async () => {
    await issue(1);

    await expect(
      service.anchorPending(workspaceId, developer),
    ).rejects.toBeInstanceOf(AppError);
    expect(anchoredRoots).toHaveLength(0);
  });
});
