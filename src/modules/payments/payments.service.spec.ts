import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';
import { InMemoryApprovalRepository } from '../approvals/infrastructure/in-memory-approval.repository';
import { ApprovalStatuses } from '../approvals/domain/approval-status';
import { InMemoryWorkspaceAccess } from '../identity/in-memory-workspace-access';
import { Decisions } from '../policies/domain/decision';
import { PaymentAuthorizationStatuses } from './domain/payment-authorization-status';
import { TransactionStatuses } from './domain/transaction-status';
import { InMemoryPaymentAuthorizationRepository } from './infrastructure/in-memory-payment-authorization.repository';
import { InMemorySettlementContext } from './infrastructure/in-memory-settlement-context';
import { InMemoryTransactionRepository } from './infrastructure/in-memory-transaction.repository';
import { StubPaymentAdapter } from './infrastructure/stub-payment.adapter';
import { PaymentsService } from './payments.service';

describe('PaymentsService', () => {
  const workspaceId = 'ws_1';
  const userSubject = 'user-1';
  const now = new Date('2026-11-11T12:00:00.000Z');

  let transactions: InMemoryTransactionRepository;
  let contexts: InMemorySettlementContext;
  let authorizations: InMemoryPaymentAuthorizationRepository;
  let approvals: InMemoryApprovalRepository;
  let workspaceAccess: InMemoryWorkspaceAccess;
  let service: PaymentsService;

  beforeEach(() => {
    transactions = new InMemoryTransactionRepository();
    contexts = new InMemorySettlementContext();
    authorizations = new InMemoryPaymentAuthorizationRepository();
    approvals = new InMemoryApprovalRepository();
    workspaceAccess = new InMemoryWorkspaceAccess();
    workspaceAccess.seed({ workspaceId, userSubject, role: 'OWNER' });
    service = new PaymentsService(
      transactions,
      contexts,
      authorizations,
      new StubPaymentAdapter(authorizations),
      approvals,
      workspaceAccess,
    );
  });

  it('settles an ALLOW decision via the stub adapter after binding authorization', async () => {
    contexts.seed({
      paymentRequestId: 'prq_allow',
      workspaceId,
      agentId: 'agt_1',
      amountBaseUnits: '50000',
      asset: 'USDC',
      network: 'eip155:84532',
      providerId: 'prov_1',
      category: 'data',
      decision: Decisions.ALLOW,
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
    expect(row.paymentRequestId).toBe('prq_allow');

    const auth = await authorizations.findByPaymentRequestId('prq_allow');
    expect(auth?.status).toBe(PaymentAuthorizationStatuses.CONSUMED);
    expect(auth?.amountBaseUnits).toBe('50000');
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
      decision: Decisions.ALLOW,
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
      decision: Decisions.BLOCK,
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
      decision: Decisions.REVIEW,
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
      decision: Decisions.REVIEW,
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
      decision: Decisions.ALLOW,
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
      decision: Decisions.ALLOW,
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
});
