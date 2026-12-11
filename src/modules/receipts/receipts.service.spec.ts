import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';
import { InMemoryWorkspaceAccess } from '../identity/in-memory-workspace-access';
import { Decisions } from '../policies/domain/decision';
import { computeReceiptHash } from './domain/receipt-hash';
import { ReceiptAnchorStatuses } from './domain/receipt-anchor-status';
import { InMemoryReceiptRepository } from './infrastructure/in-memory-receipt.repository';
import { InProcessEvidenceAnchorAdapter } from './infrastructure/in-process-evidence-anchor.adapter';
import { OffEvidenceAnchorAdapter } from './infrastructure/off-evidence-anchor.adapter';
import { ReceiptsService } from './receipts.service';

describe('ReceiptsService', () => {
  const workspaceId = 'ws_1';
  const userSubject = 'user-1';

  let receipts: InMemoryReceiptRepository;
  let workspaceAccess: InMemoryWorkspaceAccess;

  beforeEach(() => {
    receipts = new InMemoryReceiptRepository();
    workspaceAccess = new InMemoryWorkspaceAccess();
    workspaceAccess.seed({ workspaceId, userSubject, role: 'OWNER' });
  });

  function issueArgs(overrides: Record<string, unknown> = {}) {
    return {
      workspaceId,
      agentId: 'agt_1',
      paymentRequestId: 'prq_1',
      transactionId: 'tx_1',
      requestFingerprint: 'fp_1',
      policyVersion: 1,
      policyHash: 'ph',
      decision: Decisions.ALLOW,
      reasonCodes: [] as const,
      approvalId: null,
      settlementReference: 'stub:abc',
      amountBaseUnits: '1000',
      asset: 'USDC',
      network: 'eip155:84532',
      providerId: 'prov_1',
      correlationId: 'cor_1',
      ...overrides,
    };
  }

  it('issues a deterministic receipt, anchors inprocess, and is idempotent', async () => {
    const service = new ReceiptsService(
      receipts,
      workspaceAccess,
      new InProcessEvidenceAnchorAdapter(),
    );

    const first = await service.issue(issueArgs());
    expect(first.receiptHash).toBe(
      computeReceiptHash({
        paymentRequestId: 'prq_1',
        transactionId: 'tx_1',
        requestFingerprint: 'fp_1',
        policyVersion: 1,
        policyHash: 'ph',
        decision: Decisions.ALLOW,
        reasonCodes: [],
        approvalId: null,
        settlementReference: 'stub:abc',
        amountBaseUnits: '1000',
        asset: 'USDC',
        network: 'eip155:84532',
        providerId: 'prov_1',
        correlationId: 'cor_1',
      }),
    );
    expect(first.anchorStatus).toBe(ReceiptAnchorStatuses.ANCHORED);
    expect(first.anchorReference).toBe(
      `inprocess:${first.paymentRequestId}:${first.receiptHash}`,
    );
    expect(first.anchoredAt).toBeTruthy();

    const second = await service.issue(
      issueArgs({ transactionId: 'tx_other' }),
    );
    expect(second.id).toBe(first.id);
    expect(second.transactionId).toBe('tx_1');
  });

  it('leaves receipts UNANCHORED when evidence mode is off', async () => {
    const service = new ReceiptsService(
      receipts,
      workspaceAccess,
      new OffEvidenceAnchorAdapter(),
    );
    const row = await service.issue(issueArgs({ paymentRequestId: 'prq_off' }));
    expect(row.anchorStatus).toBe(ReceiptAnchorStatuses.UNANCHORED);
    expect(row.anchorReference).toBeNull();
  });

  it('requires payments:read to fetch a receipt', async () => {
    const service = new ReceiptsService(
      receipts,
      workspaceAccess,
      new InProcessEvidenceAnchorAdapter(),
    );
    const issued = await service.issue(
      issueArgs({ paymentRequestId: 'prq_2', transactionId: 'tx_2' }),
    );

    await expect(
      service.getById(workspaceId, 'stranger', issued.id),
    ).rejects.toBeInstanceOf(AppError);

    const loaded = await service.getById(workspaceId, userSubject, issued.id);
    expect(loaded.receiptHash).toBe(issued.receiptHash);

    await expect(
      service.getByPaymentRequestId(workspaceId, userSubject, 'missing'),
    ).rejects.toMatchObject({ code: ErrorCodes.RECEIPT_NOT_FOUND });
  });
});
