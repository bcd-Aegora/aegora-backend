import { ConfigService } from '@nestjs/config';
import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';
import { ChainUncertainError } from '../../infrastructure/blockchain/chain.errors';
import {
  FAKE_SETTLEMENT_TARGET,
  FakeChainAdapter,
} from '../../infrastructure/blockchain/fake-chain.adapter';
import type { BudgetPort } from '../risk/ports/budget.port';
import { InMemoryApprovalRepository } from '../approvals/infrastructure/in-memory-approval.repository';
import { RpcPaymentManagerAdapter } from './infrastructure/rpc-payment-manager.adapter';
import { VaultPaymentAdapter } from './infrastructure/vault-payment.adapter';
import { ApprovalStatuses } from '../approvals/domain/approval-status';
import { InMemoryWorkspaceAccess } from '../identity/in-memory-workspace-access';
import { Decisions } from '../policies/domain/decision';
import { PaymentAuthorizationStatuses } from './domain/payment-authorization-status';
import { TransactionStatuses } from './domain/transaction-status';
import { InMemoryPaymentAuthorizationRepository } from './infrastructure/in-memory-payment-authorization.repository';
import { InMemorySettlementContext } from './infrastructure/in-memory-settlement-context';
import { InMemoryTransactionRepository } from './infrastructure/in-memory-transaction.repository';
import { InProcessPaymentManagerAdapter } from './infrastructure/in-process-payment-manager.adapter';
import {
  StaticAssetAddressResolver,
  StaticPayToResolver,
} from './infrastructure/static-payto.resolver';
import { StubPaymentAdapter } from './infrastructure/stub-payment.adapter';
import { InMemoryServiceMetricsAdapter } from '../providers/infrastructure/in-memory-service-metrics.adapter';
import { ReceiptAnchorStatuses } from '../receipts/domain/receipt-anchor-status';
import { InMemoryReceiptRepository } from '../receipts/infrastructure/in-memory-receipt.repository';
import { InProcessEvidenceAnchorAdapter } from '../receipts/infrastructure/in-process-evidence-anchor.adapter';
import { ReceiptsService } from '../receipts/receipts.service';
import { PaymentsService } from './payments.service';

describe('PaymentsService', () => {
  const workspaceId = 'ws_1';
  const userSubject = 'user-1';
  const now = new Date('2026-11-11T12:00:00.000Z');

  let transactions: InMemoryTransactionRepository;
  let contexts: InMemorySettlementContext;
  let authorizations: InMemoryPaymentAuthorizationRepository;
  let paymentManager: InProcessPaymentManagerAdapter;
  let approvals: InMemoryApprovalRepository;
  let workspaceAccess: InMemoryWorkspaceAccess;
  let receipts: InMemoryReceiptRepository;
  let receiptsService: ReceiptsService;
  let serviceMetrics: InMemoryServiceMetricsAdapter;
  let service: PaymentsService;

  beforeEach(() => {
    transactions = new InMemoryTransactionRepository();
    contexts = new InMemorySettlementContext();
    authorizations = new InMemoryPaymentAuthorizationRepository();
    paymentManager = new InProcessPaymentManagerAdapter();
    approvals = new InMemoryApprovalRepository();
    workspaceAccess = new InMemoryWorkspaceAccess();
    workspaceAccess.seed({ workspaceId, userSubject, role: 'OWNER' });
    receipts = new InMemoryReceiptRepository();
    receiptsService = new ReceiptsService(
      receipts,
      workspaceAccess,
      new InProcessEvidenceAnchorAdapter(),
    );
    serviceMetrics = new InMemoryServiceMetricsAdapter();
    const config = {
      get: (key: string) =>
        key === 'PAYMENT_MANAGER_MODE' ? 'inprocess' : undefined,
    } as unknown as ConfigService;
    service = new PaymentsService(
      transactions,
      contexts,
      authorizations,
      paymentManager,
      {
        resolve: (_workspaceId: string, providerId: string) =>
          new StaticPayToResolver(config).resolve(workspaceId, providerId),
      },
      new StaticAssetAddressResolver(config),
      new StubPaymentAdapter(authorizations),
      approvals,
      workspaceAccess,
      undefined,
      receiptsService,
      serviceMetrics,
    );
  });

  it('settles ALLOW via stub after off-chain + PaymentManager authorize/consume', async () => {
    contexts.seed({
      paymentRequestId: 'prq_allow',
      workspaceId,
      agentId: 'agt_1',
      amountBaseUnits: '50000',
      asset: 'USDC',
      network: 'eip155:84532',
      providerId: 'prov_1',
      category: 'data',
      requestFingerprint: 'fp_test',
      decision: Decisions.ALLOW,
      reasonCodes: [],
      policyVersion: 1,
      policyHash: 'hash',
      approvalId: null,
      correlationId: 'cor_1',
    });

    const row = await service.settle({
      workspaceId,
      userSubject,
      paymentRequestId: 'prq_allow',
      now,
    });

    expect(row.status).toBe(TransactionStatuses.SETTLED);
    expect(row.settlementReference).toMatch(/^stub:/);
    expect(row.decision).toBe(Decisions.ALLOW);
    expect(row.policyVersion).toBe(1);

    const receipt = await receipts.findByPaymentRequestId('prq_allow');
    expect(receipt?.transactionId).toBe(row.id);
    expect(receipt?.receiptHash).toMatch(/^[a-f0-9]{64}$/);
    expect(receipt?.requestFingerprint).toBe('fp_test');
    expect(receipt?.anchorStatus).toBe(ReceiptAnchorStatuses.ANCHORED);
    expect(receipt?.anchorReference).toBe(`inprocess:${receipt!.receiptHash}`);

    const metric = await serviceMetrics.findByProviderKey(
      workspaceId,
      'prov_1',
    );
    expect(metric?.settledCount).toBe(1);
    expect(metric?.failedCount).toBe(0);

    const auth = await authorizations.findByPaymentRequestId('prq_allow');
    expect(auth?.status).toBe(PaymentAuthorizationStatuses.CONSUMED);
    // Consumed on PaymentManager → not ready for a second settle.
    expect(
      await paymentManager.isReady(
        {
          paymentId: 'prq_allow',
          agentId: 'agt_1',
          payTo: '0x0000000000000000000000000000000000000001',
          assetAddress: '0x0000000000000000000000000000000000000002',
          amountBaseUnits: '50000',
        },
        now,
      ),
    ).toBe(false);
  });

  it('returns the same transaction for idempotent settle retries', async () => {
    contexts.seed({
      paymentRequestId: 'prq_retry',
      workspaceId,
      agentId: 'agt_1',
      amountBaseUnits: '50000',
      asset: 'USDC',
      network: 'eip155:84532',
      providerId: 'prov_1',
      category: null,
      requestFingerprint: 'fp_test',
      decision: Decisions.ALLOW,
      reasonCodes: [],
      policyVersion: 1,
      policyHash: 'hash',
      approvalId: null,
      correlationId: null,
    });

    const first = await service.settle({
      workspaceId,
      userSubject,
      paymentRequestId: 'prq_retry',
      now,
    });
    const second = await service.settle({
      workspaceId,
      userSubject,
      paymentRequestId: 'prq_retry',
      now,
    });

    expect(second.id).toBe(first.id);
    expect(second.settlementReference).toBe(first.settlementReference);
  });

  it('refuses to settle BLOCK decisions and never authorizes', async () => {
    contexts.seed({
      paymentRequestId: 'prq_block',
      workspaceId,
      agentId: 'agt_1',
      amountBaseUnits: '50000',
      asset: 'USDC',
      network: 'eip155:84532',
      providerId: 'prov_1',
      category: 'data',
      requestFingerprint: 'fp_test',
      decision: Decisions.BLOCK,
      reasonCodes: [],
      policyVersion: 1,
      policyHash: 'hash',
      approvalId: null,
      correlationId: null,
    });

    await expect(
      service.settle({
        workspaceId,
        userSubject,
        paymentRequestId: 'prq_block',
        now,
      }),
    ).rejects.toMatchObject({
      code: ErrorCodes.PAYMENT_SETTLEMENT_DENIED,
    } satisfies Partial<AppError>);

    expect(await authorizations.findByPaymentRequestId('prq_block')).toBeNull();
  });

  it('refuses REVIEW while approval is still PENDING', async () => {
    const pending = await approvals.create({
      workspaceId,
      agentId: 'agt_1',
      paymentRequestId: 'prq_review_pending',
      policyDecisionId: 'dec_pending',
      amountBaseUnits: '150000',
      asset: 'USDC',
      network: 'eip155:84532',
      providerId: 'prov_1',
      category: 'data',
      reasonCodes: [],
      policyVersion: 1,
      policyHash: 'hash',
      expiresAt: new Date('2026-11-11T13:00:00.000Z'),
    });
    contexts.seed({
      paymentRequestId: 'prq_review_pending',
      workspaceId,
      agentId: 'agt_1',
      amountBaseUnits: '150000',
      asset: 'USDC',
      network: 'eip155:84532',
      providerId: 'prov_1',
      category: 'data',
      requestFingerprint: 'fp_test',
      decision: Decisions.REVIEW,
      reasonCodes: [],
      policyVersion: 1,
      policyHash: 'hash',
      approvalId: pending.id,
      correlationId: null,
    });

    await expect(
      service.settle({
        workspaceId,
        userSubject,
        paymentRequestId: 'prq_review_pending',
        now,
      }),
    ).rejects.toMatchObject({
      code: ErrorCodes.PAYMENT_SETTLEMENT_DENIED,
    } satisfies Partial<AppError>);
  });

  it('settles REVIEW after APPROVED approval', async () => {
    const approval = await approvals.create({
      workspaceId,
      agentId: 'agt_1',
      paymentRequestId: 'prq_review',
      policyDecisionId: 'dec_1',
      amountBaseUnits: '150000',
      asset: 'USDC',
      network: 'eip155:84532',
      providerId: 'prov_1',
      category: 'data',
      reasonCodes: [],
      policyVersion: 1,
      policyHash: 'hash',
      expiresAt: new Date('2026-11-11T13:00:00.000Z'),
    });
    await approvals.decide({
      id: approval.id,
      status: ApprovalStatuses.APPROVED,
      decidedBySubject: userSubject,
      decidedAt: now,
      decisionNote: null,
    });
    contexts.seed({
      paymentRequestId: 'prq_review',
      workspaceId,
      agentId: 'agt_1',
      amountBaseUnits: '150000',
      asset: 'USDC',
      network: 'eip155:84532',
      providerId: 'prov_1',
      category: 'data',
      requestFingerprint: 'fp_test',
      decision: Decisions.REVIEW,
      reasonCodes: [],
      policyVersion: 1,
      policyHash: 'hash',
      approvalId: approval.id,
      correlationId: null,
    });

    const settled = await service.settle({
      workspaceId,
      userSubject,
      paymentRequestId: 'prq_review',
      now,
    });
    expect(settled.status).toBe(TransactionStatuses.SETTLED);
  });

  it('denies REVIEWER settlement', async () => {
    workspaceAccess.seed({
      workspaceId,
      userSubject: 'reviewer-1',
      role: 'REVIEWER',
    });
    contexts.seed({
      paymentRequestId: 'prq_role',
      workspaceId,
      agentId: 'agt_1',
      amountBaseUnits: '1000',
      asset: 'USDC',
      network: 'eip155:84532',
      providerId: 'prov_1',
      category: null,
      requestFingerprint: 'fp_test',
      decision: Decisions.ALLOW,
      reasonCodes: [],
      policyVersion: 1,
      policyHash: 'hash',
      approvalId: null,
      correlationId: null,
    });

    await expect(
      service.settle({
        workspaceId,
        userSubject: 'reviewer-1',
        paymentRequestId: 'prq_role',
        now,
      }),
    ).rejects.toMatchObject({
      code: ErrorCodes.WORKSPACE_ROLE_DENIED,
    } satisfies Partial<AppError>);
  });

  it('records FAILED when the stub provider forces failure and still consumes auth', async () => {
    contexts.seed({
      paymentRequestId: 'prq_fail',
      workspaceId,
      agentId: 'agt_1',
      amountBaseUnits: '1000',
      asset: 'USDC',
      network: 'eip155:84532',
      providerId: 'prov_stub_fail',
      category: null,
      requestFingerprint: 'fp_test',
      decision: Decisions.ALLOW,
      reasonCodes: [],
      policyVersion: 1,
      policyHash: 'hash',
      approvalId: null,
      correlationId: null,
    });

    const row = await service.settle({
      workspaceId,
      userSubject,
      paymentRequestId: 'prq_fail',
      now,
    });
    expect(row.status).toBe(TransactionStatuses.FAILED);
    expect(row.failureDetail).toMatch(/forced failure/i);
    expect(
      (await authorizations.findByPaymentRequestId('prq_fail'))?.status,
    ).toBe(PaymentAuthorizationStatuses.CONSUMED);
  });

  describe('on-chain settlement', () => {
    const payTo = '0x00000000000000000000000000000000000000a1';
    const policyHash = 'ab'.repeat(32);
    let chain: FakeChainAdapter;
    let budget: { commit: jest.Mock; release: jest.Mock };
    let onChain: PaymentsService;

    beforeEach(async () => {
      chain = new FakeChainAdapter();
      await chain.registerAgent('agt_1', 100_000n);
      await chain.registerProvider('prov_1', payTo);
      await chain.anchorPolicy('agt_1', policyHash, 1n);
      budget = { commit: jest.fn(), release: jest.fn() };
      onChain = new PaymentsService(
        transactions,
        contexts,
        authorizations,
        new RpcPaymentManagerAdapter(chain),
        { resolve: async () => payTo },
        { resolve: async () => FAKE_SETTLEMENT_TARGET.asset },
        new VaultPaymentAdapter(chain, authorizations),
        approvals,
        workspaceAccess,
        budget as unknown as BudgetPort,
        receiptsService,
        serviceMetrics,
      );
      contexts.seed({
        paymentRequestId: 'prq_chain',
        workspaceId,
        agentId: 'agt_1',
        amountBaseUnits: '50000',
        asset: 'USDC',
        network: 'eip155:84532',
        providerId: 'prov_1',
        category: null,
        requestFingerprint: 'fp_test',
        decision: Decisions.ALLOW,
        reasonCodes: [],
        policyVersion: 1,
        policyHash,
        approvalId: null,
        correlationId: null,
      });
    });

    // The fake chain uses the real clock, so these settle at the current time.
    const settle = () =>
      onChain.settle({
        workspaceId,
        userSubject,
        paymentRequestId: 'prq_chain',
      });

    it('pays once through the vault and commits the budget', async () => {
      chain.fundVault('agt_1', 80_000n);

      const first = await settle();
      const second = await settle();

      expect(first.status).toBe(TransactionStatuses.SETTLED);
      expect(first.settlementReference).toMatch(/^0x[a-f0-9]{64}$/);
      expect(second.id).toBe(first.id);
      await expect(chain.getVaultBalance('agt_1')).resolves.toBe(30_000n);
      expect(budget.commit).toHaveBeenCalledWith('prq_chain');
      expect(await receipts.findByPaymentRequestId('prq_chain')).not.toBeNull();
    });

    it('records FAILED and releases the budget when the vault has no funds', async () => {
      const row = await settle();

      expect(row.status).toBe(TransactionStatuses.FAILED);
      expect(row.failureDetail).toContain('InsufficientBalance');
      expect(budget.release).toHaveBeenCalledWith('prq_chain');
      expect(await receipts.findByPaymentRequestId('prq_chain')).toBeNull();
    });

    it('holds the budget and issues no receipt when the outcome is unknown', async () => {
      chain.fundVault('agt_1', 80_000n);
      const txHash = `0x${'c'.repeat(64)}`;
      const execute = jest
        .spyOn(chain, 'executePayment')
        .mockRejectedValue(new ChainUncertainError('Receipt timeout', txHash));

      const row = await settle();
      const retry = await settle();

      expect(row.status).toBe(TransactionStatuses.UNCERTAIN);
      expect(row.settlementReference).toBe(txHash);
      expect(retry.status).toBe(TransactionStatuses.UNCERTAIN);
      expect(execute).toHaveBeenCalledTimes(1);
      expect(budget.commit).not.toHaveBeenCalled();
      expect(budget.release).not.toHaveBeenCalled();
      expect(await receipts.findByPaymentRequestId('prq_chain')).toBeNull();
      const auth = await authorizations.findByPaymentRequestId('prq_chain');
      expect(auth?.status).toBe(PaymentAuthorizationStatuses.AUTHORIZED);
    });
  });

  it('lists workspace transactions newest first', async () => {
    contexts.seed({
      paymentRequestId: 'prq_list_a',
      workspaceId,
      agentId: 'agt_1',
      amountBaseUnits: '1000',
      asset: 'USDC',
      network: 'eip155:84532',
      providerId: 'prov_1',
      category: null,
      requestFingerprint: 'fp_test',
      decision: Decisions.ALLOW,
      reasonCodes: [],
      policyVersion: 1,
      policyHash: 'hash',
      approvalId: null,
      correlationId: null,
    });
    contexts.seed({
      paymentRequestId: 'prq_list_b',
      workspaceId,
      agentId: 'agt_1',
      amountBaseUnits: '2000',
      asset: 'USDC',
      network: 'eip155:84532',
      providerId: 'prov_1',
      category: null,
      requestFingerprint: 'fp_test',
      decision: Decisions.ALLOW,
      reasonCodes: [],
      policyVersion: 1,
      policyHash: 'hash',
      approvalId: null,
      correlationId: null,
    });

    await service.settle({
      workspaceId,
      userSubject,
      paymentRequestId: 'prq_list_a',
      now,
    });
    await service.settle({
      workspaceId,
      userSubject,
      paymentRequestId: 'prq_list_b',
      now,
    });

    const rows = await service.list(workspaceId, userSubject);
    expect(rows).toHaveLength(2);
    expect(rows[0]!.paymentRequestId).toBe('prq_list_b');
    expect(rows[1]!.paymentRequestId).toBe('prq_list_a');
  });
});
