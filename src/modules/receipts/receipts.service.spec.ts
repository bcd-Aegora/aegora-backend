import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';
import { InMemoryWorkspaceAccess } from '../identity/in-memory-workspace-access';
import { Decisions } from '../policies/domain/decision';
import { computeReceiptHash } from './domain/receipt-hash';
import { InMemoryReceiptRepository } from './infrastructure/in-memory-receipt.repository';
import { ReceiptsService } from './receipts.service';

describe('ReceiptsService', () => {
  const workspaceId = 'ws_1';
  const userSubject = 'user-1';

  let receipts: InMemoryReceiptRepository;
  let workspaceAccess: InMemoryWorkspaceAccess;
  let service: ReceiptsService;

  beforeEach(() => {
    receipts = new InMemoryReceiptRepository();
    workspaceAccess = new InMemoryWorkspaceAccess();
    workspaceAccess.seed({ workspaceId, userSubject, role: 'OWNER' });
    service = new ReceiptsService(receipts, workspaceAccess);
  });

  it('issues a deterministic receipt and is idempotent on payment request', async () => {
    const first = await service.issue({
      workspaceId,
      agentId: 'agt_1',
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
    });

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

    const second = await service.issue({
      workspaceId,
      agentId: 'agt_1',
      paymentRequestId: 'prq_1',
      transactionId: 'tx_other',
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
    });
    expect(second.id).toBe(first.id);
    expect(second.transactionId).toBe('tx_1');
  });

  it('requires payments:read to fetch a receipt', async () => {
    const issued = await service.issue({
      workspaceId,
      agentId: 'agt_1',
      paymentRequestId: 'prq_2',
      transactionId: 'tx_2',
      requestFingerprint: 'fp_2',
      policyVersion: 1,
      policyHash: 'ph',
      decision: Decisions.ALLOW,
      reasonCodes: [],
      approvalId: null,
      settlementReference: 'stub:xyz',
      amountBaseUnits: '2000',
      asset: 'USDC',
      network: 'eip155:84532',
      providerId: 'prov_1',
      correlationId: null,
    });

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
