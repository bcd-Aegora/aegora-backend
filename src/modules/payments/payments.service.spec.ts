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
import type { GovernanceState } from './ports/governance-state.port';
import type { RegistryReadinessResult } from './ports/registry-readiness.port';
import type { SettlementContext } from './ports/settlement-context.port';
import { AgentStatuses } from '../agents/domain/agent-status';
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
  let governance: GovernanceState;
  /** Recipient the resolver returns at settlement; null uses the static one. */
  let currentPayTo: string | null;
  let registryReadiness: RegistryReadinessResult;
  let readinessChecks: Array<Record<string, unknown>>;
  /** Set to make the paid-service gate refuse. */
  let gateRefusal: AppError | null;

  beforeEach(() => {
    gateRefusal = null;
    governance = {
      agentStatus: AgentStatuses.ACTIVE,
      activePolicy: {
        version: 1,
        policyHash: 'hash',
        activeFrom: null,
        expiresAt: null,
      },
      incidentActive: false,
      providerVerified: true,
    };
    currentPayTo = null;
    registryReadiness = { state: 'READY' };
    readinessChecks = [];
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
          currentPayTo
            ? Promise.resolve(currentPayTo)
            : new StaticPayToResolver(config).resolve(workspaceId, providerId),
      },
      new StaticAssetAddressResolver(config),
      new StubPaymentAdapter(authorizations),
      approvals,
      workspaceAccess,
      { read: () => Promise.resolve(governance) },
      {
        check: (input) => {
          readinessChecks.push(input);
          return Promise.resolve(registryReadiness);
        },
      },
      undefined,
      receiptsService,
      serviceMetrics,
      undefined,
      undefined,
      undefined,
      {
        assertPayable: () =>
          gateRefusal ? Promise.reject(gateRefusal) : Promise.resolve(),
      },
    );
  });

  it('leaves the request untouched when the paid-service gate refuses', async () => {
    gateRefusal = new AppError(
      ErrorCodes.PAYMENT_SETTLEMENT_DENIED,
      'Service is not active',
      409,
    );
    contexts.seed({
      paymentRequestId: 'prq_gate',
      workspaceId,
      agentId: 'agt_1',
      amountBaseUnits: '1000',
      asset: 'USDC',
      network: 'eip155:84532',
      providerId: 'fx',
      category: null,
      payToSnapshot: null,
      evaluatedAt: now,
      requestFingerprint: 'fp_gate',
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
        userSubject,
        paymentRequestId: 'prq_gate',
        now,
      }),
    ).rejects.toMatchObject({ code: ErrorCodes.PAYMENT_SETTLEMENT_DENIED });
    await expect(
      authorizations.findByPaymentRequestId('prq_gate'),
    ).resolves.toBeNull();
    await expect(
      transactions.findByPaymentRequestId('prq_gate'),
    ).resolves.toBeNull();
  });

  it('submits a transaction once', async () => {
    const row = await transactions.create({
      workspaceId,
      agentId: 'agt_1',
      paymentRequestId: 'prq_once',
      amountBaseUnits: '1',
      asset: 'USDC',
      network: 'eip155:84532',
      providerId: 'prov_1',
      createdBySubject: userSubject,
      correlationId: null,
    });
    await expect(
      transactions.markSubmitted(row.id, now),
    ).resolves.not.toBeNull();
    await expect(transactions.markSubmitted(row.id, now)).resolves.toBeNull();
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
      payToSnapshot: null,
      evaluatedAt: now,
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

  describe('Registry readiness gate (rpc-v2)', () => {
    function seedAllow(paymentRequestId: string) {
      contexts.seed({
        paymentRequestId,
        workspaceId,
        agentId: 'agt_1',
        amountBaseUnits: '50000',
        asset: 'USDC',
        network: 'eip155:84532',
        providerId: 'prov_1',
        category: 'data',
        payToSnapshot: null,
        evaluatedAt: now,
        requestFingerprint: 'fp_gate',
        decision: Decisions.ALLOW,
        reasonCodes: [],
        policyVersion: 1,
        policyHash: 'hash',
        approvalId: null,
        correlationId: 'cor_gate',
      });
    }

    it('checks the agent, provider key and decision policy version', async () => {
      seedAllow('prq_gate_ok');
      await service.settle({
        workspaceId,
        userSubject,
        paymentRequestId: 'prq_gate_ok',
        now,
      });
      expect(readinessChecks).toEqual([
        {
          workspaceId,
          agentId: 'agt_1',
          providerKey: 'prov_1',
          policyVersion: 1,
        },
      ]);
    });

    it.each([
      [
        'PENDING',
        ErrorCodes.CHAIN_SYNC_PENDING,
        /still in progress; retry shortly\. job detail/,
      ],
      ['FAILED', ErrorCodes.CHAIN_SYNC_FAILED, /failed\. job detail/],
    ] as const)(
      'refuses with 409 when sync is %s, before authorizing anything',
      async (state, code, message) => {
        seedAllow(`prq_gate_${state}`);
        registryReadiness = { state, detail: 'job detail' };
        const authorize = jest.spyOn(paymentManager, 'authorize');

        const error = await service
          .settle({
            workspaceId,
            userSubject,
            paymentRequestId: `prq_gate_${state}`,
            now,
          })
          .catch((caught: unknown) => caught);

        expect(error).toBeInstanceOf(AppError);
        expect(error).toMatchObject({ code, httpStatus: 409 });
        expect((error as Error).message).toMatch(message);
        expect(authorize).not.toHaveBeenCalled();
        expect(
          await authorizations.findByPaymentRequestId(`prq_gate_${state}`),
        ).toBeNull();
        expect(
          await transactions.findByPaymentRequestId(`prq_gate_${state}`),
        ).toBeNull();
      },
    );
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
      payToSnapshot: null,
      evaluatedAt: now,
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

  it('refuses a settle by a key bound to another agent, as if the request were missing', async () => {
    contexts.seed({
      paymentRequestId: 'prq_bound',
      workspaceId,
      agentId: 'agt_1',
      amountBaseUnits: '50000',
      asset: 'USDC',
      network: 'eip155:84532',
      providerId: 'prov_1',
      category: null,
      payToSnapshot: null,
      evaluatedAt: now,
      requestFingerprint: 'fp_bound',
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
        userSubject,
        paymentRequestId: 'prq_bound',
        apiKeyAgentId: 'agt_other',
        now,
      }),
    ).rejects.toMatchObject({
      code: ErrorCodes.PAYMENT_REQUEST_NOT_FOUND,
      httpStatus: 404,
    });
  });

  it('settles for a key bound to the request agent', async () => {
    contexts.seed({
      paymentRequestId: 'prq_bound_ok',
      workspaceId,
      agentId: 'agt_1',
      amountBaseUnits: '50000',
      asset: 'USDC',
      network: 'eip155:84532',
      providerId: 'prov_1',
      category: null,
      payToSnapshot: null,
      evaluatedAt: now,
      requestFingerprint: 'fp_bound_ok',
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
      paymentRequestId: 'prq_bound_ok',
      apiKeyAgentId: 'agt_1',
      now,
    });

    expect(row.id).toEqual(expect.any(String));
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
      payToSnapshot: null,
      evaluatedAt: now,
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
      payToSnapshot: null,
      evaluatedAt: now,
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
      payToSnapshot: null,
      evaluatedAt: now,
      requestFingerprint: 'fp_test',
      decision: Decisions.REVIEW,
      reasonCodes: [],
      policyVersion: 1,
      policyHash: 'hash',
      approvalId: approval.id,
      correlationId: null,
    });

    const authorize = jest.spyOn(paymentManager, 'authorize');

    const settled = await service.settle({
      workspaceId,
      userSubject,
      paymentRequestId: 'prq_review',
      now,
    });
    expect(settled.status).toBe(TransactionStatuses.SETTLED);
    // Fail closed: the manager is told approval is required, so rpc-v2 demands approver signatures.
    expect(authorize).toHaveBeenCalledWith(
      expect.objectContaining({
        paymentId: 'prq_review',
        workspaceId,
        requiresApproval: true,
      }),
    );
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
      payToSnapshot: null,
      evaluatedAt: now,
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
      payToSnapshot: null,
      evaluatedAt: now,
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

  describe('budget reservation', () => {
    /** A PaymentsService whose budget answers the claim as given. */
    function serviceWithClaim(claimed: boolean) {
      const budget = {
        claimForSettlement: jest.fn().mockResolvedValue(claimed),
        commit: jest.fn(),
        release: jest.fn(),
      };
      const authorize = jest.spyOn(authorizations, 'authorize');
      const local = new PaymentsService(
        transactions,
        contexts,
        authorizations,
        paymentManager,
        { resolve: () => Promise.resolve(`0x${'a'.repeat(40)}`) },
        { resolve: () => Promise.resolve(`0x${'b'.repeat(40)}`) },
        new StubPaymentAdapter(authorizations),
        approvals,
        workspaceAccess,
        { read: () => Promise.resolve(governance) },
        { check: () => Promise.resolve({ state: 'READY' }) },
        budget as unknown as BudgetPort,
      );
      contexts.seed({
        paymentRequestId: 'prq_claim',
        workspaceId,
        agentId: 'agt_1',
        amountBaseUnits: '50000',
        asset: 'USDC',
        network: 'eip155:84532',
        providerId: 'prov_1',
        category: 'data',
        payToSnapshot: null,
        evaluatedAt: now,
        requestFingerprint: 'fp_claim',
        decision: Decisions.ALLOW,
        reasonCodes: [],
        policyVersion: 1,
        policyHash: 'hash',
        approvalId: null,
        correlationId: null,
      });
      const settle = () =>
        local.settle({
          workspaceId,
          userSubject,
          paymentRequestId: 'prq_claim',
          now,
        });
      return { budget, authorize, settle };
    }

    it('claims the reservation before paying', async () => {
      const { budget, settle } = serviceWithClaim(true);

      await expect(settle()).resolves.toMatchObject({
        status: TransactionStatuses.SETTLED,
      });
      expect(budget.claimForSettlement).toHaveBeenCalledWith('prq_claim', now);
    });

    it('refuses to pay once the reservation was released', async () => {
      const { authorize, settle } = serviceWithClaim(false);

      await expect(settle()).rejects.toMatchObject({
        code: ErrorCodes.PAYMENT_SETTLEMENT_DENIED,
      });
      expect(authorize).not.toHaveBeenCalled();
      await expect(
        transactions.findByPaymentRequestId('prq_claim'),
      ).resolves.toBeNull();
    });
  });

  describe('rechecks before paying', () => {
    const MINUTE = 60_000;
    const paymentRequestId = 'prq_recheck';
    const seenPayTo = '0x00000000000000000000000000000000000000a1';
    const otherPayTo = '0x00000000000000000000000000000000000000b2';
    const at = (offsetMs: number) => new Date(now.getTime() + offsetMs);

    function seed(overrides: Partial<SettlementContext> = {}) {
      contexts.seed({
        paymentRequestId,
        workspaceId,
        agentId: 'agt_1',
        amountBaseUnits: '50000',
        asset: 'USDC',
        network: 'eip155:84532',
        providerId: 'prov_1',
        category: null,
        payToSnapshot: null,
        evaluatedAt: now,
        requestFingerprint: 'fp_test',
        decision: Decisions.ALLOW,
        reasonCodes: [],
        policyVersion: 1,
        policyHash: 'hash',
        approvalId: null,
        correlationId: null,
        ...overrides,
      });
    }

    async function seedApproved(decidedAt: Date) {
      const approval = await approvals.create({
        workspaceId,
        agentId: 'agt_1',
        paymentRequestId,
        policyDecisionId: 'dec_recheck',
        amountBaseUnits: '50000',
        asset: 'USDC',
        network: 'eip155:84532',
        providerId: 'prov_1',
        category: null,
        reasonCodes: [],
        policyVersion: 1,
        policyHash: 'hash',
        expiresAt: at(60 * MINUTE),
      });
      await approvals.decide({
        id: approval.id,
        status: ApprovalStatuses.APPROVED,
        decidedBySubject: userSubject,
        decidedAt,
        decisionNote: null,
      });
      seed({ decision: Decisions.REVIEW, approvalId: approval.id });
    }

    const settle = (when: Date = now) =>
      service.settle({
        workspaceId,
        userSubject,
        paymentRequestId,
        now: when,
      });

    async function expectDenied(
      attempt: Promise<unknown>,
      message: RegExp,
      code: string = ErrorCodes.PAYMENT_SETTLEMENT_DENIED,
    ) {
      await expect(attempt).rejects.toMatchObject({
        code,
        message: expect.stringMatching(message) as string,
      });
      // Nothing was authorized or recorded, so nothing could be paid.
      expect(
        await authorizations.findByPaymentRequestId(paymentRequestId),
      ).toBeNull();
      expect(
        await transactions.findByPaymentRequestId(paymentRequestId),
      ).toBeNull();
    }

    it('refuses to pay a provider that is no longer verified', async () => {
      seed();
      governance.providerVerified = false;

      await expect(
        service.settle({
          workspaceId,
          userSubject,
          paymentRequestId,
          now,
        }),
      ).rejects.toMatchObject({
        code: ErrorCodes.PAYMENT_SETTLEMENT_DENIED,
        message: expect.stringContaining('no longer verified'),
      });
      await expect(
        transactions.findByPaymentRequestId(paymentRequestId),
      ).resolves.toBeNull();
    });

    it.each([AgentStatuses.PAUSED, AgentStatuses.REVOKED])(
      'denies when the agent is %s after preflight',
      async (status) => {
        seed();
        governance.agentStatus = status;
        await expectDenied(settle(), /agent/i);
      },
    );

    it('denies while an incident is active', async () => {
      seed();
      governance.incidentActive = true;
      await expectDenied(settle(), /incident/i);
    });

    it('denies when a newer policy version is active', async () => {
      seed();
      governance.activePolicy = {
        version: 2,
        policyHash: 'hash-2',
        activeFrom: null,
        expiresAt: null,
      };
      await expectDenied(settle(), /policy changed/i);
    });

    it('denies when the agent has no active policy', async () => {
      seed();
      governance.activePolicy = null;
      await expectDenied(settle(), /policy/i);
    });

    it('denies once the policy has expired', async () => {
      seed();
      governance.activePolicy!.expiresAt = at(MINUTE);
      await expectDenied(settle(at(2 * MINUTE)), /active window/i);
    });

    it('settles an ALLOW just inside 15 minutes', async () => {
      seed();
      const row = await settle(at(15 * MINUTE - 1));
      expect(row.status).toBe(TransactionStatuses.SETTLED);
    });

    it('denies an ALLOW that is 15 minutes old', async () => {
      seed();
      await expectDenied(settle(at(15 * MINUTE)), /preflight again/i);
    });

    it('pays an approval inside both its 60-minute window and its expiry', async () => {
      await seedApproved(at(20 * MINUTE));
      const row = await settle(at(50 * MINUTE));
      expect(row.status).toBe(TransactionStatuses.SETTLED);
    });

    it('denies an approval used after its own expiry, even when it was given recently', async () => {
      // Approval expires at preflight + 60 min; it was given at +50 min.
      await seedApproved(at(50 * MINUTE));
      await expectDenied(
        settle(at(61 * MINUTE)),
        /preflight again/i,
        ErrorCodes.APPROVAL_EXPIRED,
      );
    });

    it('denies an approval used an hour after it was given', async () => {
      await seedApproved(now);
      await expectDenied(
        settle(at(60 * MINUTE)),
        /preflight again/i,
        ErrorCodes.APPROVAL_EXPIRED,
      );
    });

    it('settles when the recipient matches preflight, ignoring letter case', async () => {
      seed({ payToSnapshot: `0x${seenPayTo.slice(2).toUpperCase()}` });
      currentPayTo = seenPayTo;
      const row = await settle();
      expect(row.status).toBe(TransactionStatuses.SETTLED);
    });

    it('denies when the recipient changed after preflight', async () => {
      seed({ payToSnapshot: seenPayTo });
      currentPayTo = otherPayTo;
      await expectDenied(settle(), /recipient/i);
    });

    it('still returns a settled payment after the agent is revoked', async () => {
      seed();
      const first = await settle();
      governance.agentStatus = AgentStatuses.REVOKED;
      const retry = await settle(at(24 * 60 * MINUTE));
      expect(retry.id).toBe(first.id);
    });
  });

  describe('on-chain settlement', () => {
    const payTo = '0x00000000000000000000000000000000000000a1';
    const policyHash = 'ab'.repeat(32);
    let chain: FakeChainAdapter;
    let budget: {
      claimForSettlement: jest.Mock;
      commit: jest.Mock;
      release: jest.Mock;
    };
    let onChain: PaymentsService;

    beforeEach(async () => {
      chain = new FakeChainAdapter();
      await chain.registerAgent('agt_1', 100_000n);
      await chain.registerProvider('prov_1', payTo);
      await chain.anchorPolicy('agt_1', policyHash, 1n);
      budget = {
        claimForSettlement: jest.fn().mockResolvedValue(true),
        commit: jest.fn(),
        release: jest.fn(),
      };
      governance.activePolicy!.policyHash = policyHash;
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
        { read: () => Promise.resolve(governance) },
        { check: () => Promise.resolve({ state: 'READY' }) },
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
        payToSnapshot: null,
        evaluatedAt: new Date(),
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

    it('tells the manager an ALLOW payment needs no approver signatures', async () => {
      chain.fundVault('agt_1', 80_000n);
      const authorize = jest.spyOn(
        RpcPaymentManagerAdapter.prototype,
        'authorize',
      );

      await settle();

      expect(authorize).toHaveBeenCalledWith(
        expect.objectContaining({
          requiresApproval: false,
          workspaceId,
          requestFingerprint: 'fp_test',
        }),
      );
      authorize.mockRestore();
    });

    it('keeps the hold and writes no transaction when the manager refuses, so a retry can still pay', async () => {
      chain.fundVault('agt_1', 80_000n);
      const refusal = new AppError(
        ErrorCodes.PAYMENT_MANAGER_DENIED,
        'PaymentManager authorize rejected: ApprovalsRequired',
        409,
      );
      const authorize = jest
        .spyOn(RpcPaymentManagerAdapter.prototype, 'authorize')
        .mockRejectedValueOnce(refusal);

      await expect(settle()).rejects.toBe(refusal);
      // The vault transfer runs after authorize, so nothing was paid yet: no transaction, and the hold is neither spent nor freed.
      expect(await transactions.findByPaymentRequestId('prq_chain')).toBeNull();
      expect(budget.commit).not.toHaveBeenCalled();
      expect(budget.release).not.toHaveBeenCalled();

      const row = await settle();

      expect(row.status).toBe(TransactionStatuses.SETTLED);
      expect(budget.claimForSettlement).toHaveBeenCalledTimes(2);
      expect(budget.commit).toHaveBeenCalledWith('prq_chain');
      authorize.mockRestore();
    });

    describe('reconciliation', () => {
      const txHash = `0x${'c'.repeat(64)}`;

      const reconcile = (transactionId: string) =>
        onChain.reconcile({ workspaceId, userSubject, transactionId });

      /** Settles while the vault call times out, leaving the outcome unknown. */
      async function leaveUnknown() {
        chain.fundVault('agt_1', 80_000n);
        const execute = jest
          .spyOn(chain, 'executePayment')
          .mockRejectedValueOnce(
            new ChainUncertainError('Receipt timeout', txHash),
          );
        const row = await settle();
        expect(row.status).toBe(TransactionStatuses.UNCERTAIN);
        execute.mockClear();
        return { row, execute };
      }

      /** Moves the chain clock past the authorization's lifetime. */
      const passExpiry = () =>
        jest
          .spyOn(chain, 'getBlockTimestamp')
          .mockResolvedValue(BigInt(Math.floor(Date.now() / 1000) + 3600));

      async function expectUntouched() {
        expect(budget.commit).not.toHaveBeenCalled();
        expect(budget.release).not.toHaveBeenCalled();
        expect(await receipts.findByPaymentRequestId('prq_chain')).toBeNull();
      }

      /** Far enough past submission for the sweep to look. */
      const fiveMinutesOn = () => new Date(Date.now() + 5 * 60_000);

      it('the sweep finishes a stuck payment without anyone asking', async () => {
        const { row } = await leaveUnknown();
        await chain.executePayment('prq_chain', 'agt_1', payTo, 50_000n);

        await onChain.reconcileStuck(fiveMinutesOn());

        const after = await transactions.findById(row.id);
        expect(after?.status).toBe(TransactionStatuses.SETTLED);
        expect(budget.commit).toHaveBeenCalledWith('prq_chain');
      });

      it('the sweep leaves a payment that was only just submitted', async () => {
        const { row } = await leaveUnknown();
        await chain.executePayment('prq_chain', 'agt_1', payTo, 50_000n);

        await onChain.reconcileStuck(new Date());

        const after = await transactions.findById(row.id);
        expect(after?.status).toBe(TransactionStatuses.UNCERTAIN);
        await expectUntouched();
      });

      it('the sweep never pays, and keeps the hold while the outcome is open', async () => {
        const { row, execute } = await leaveUnknown();

        await onChain.reconcileStuck(fiveMinutesOn());

        const after = await transactions.findById(row.id);
        expect(after?.status).toBe(TransactionStatuses.UNCERTAIN);
        expect(execute).not.toHaveBeenCalled();
        await expectUntouched();
      });

      it('records SETTLED once the chain shows the payment', async () => {
        const { row } = await leaveUnknown();
        // The payment that timed out reaches the chain after all.
        await chain.executePayment('prq_chain', 'agt_1', payTo, 50_000n);

        const resolved = await reconcile(row.id);

        expect(resolved.status).toBe(TransactionStatuses.SETTLED);
        expect(resolved.settlementReference).toMatch(/^0x[a-f0-9]{64}$/);
        expect(budget.commit).toHaveBeenCalledWith('prq_chain');
        expect(
          await receipts.findByPaymentRequestId('prq_chain'),
        ).not.toBeNull();
        const auth = await authorizations.findByPaymentRequestId('prq_chain');
        expect(auth?.status).toBe(PaymentAuthorizationStatuses.CONSUMED);
        await expect(chain.getVaultBalance('agt_1')).resolves.toBe(30_000n);
      });

      it('records FAILED once the authorization expired unpaid, without paying', async () => {
        const { row, execute } = await leaveUnknown();
        passExpiry();

        const resolved = await reconcile(row.id);

        expect(resolved.status).toBe(TransactionStatuses.FAILED);
        expect(resolved.failureDetail).toContain('expired');
        expect(resolved.settlementReference).toBe(txHash);
        expect(budget.release).toHaveBeenCalledWith('prq_chain');
        expect(await receipts.findByPaymentRequestId('prq_chain')).toBeNull();
        expect(execute).not.toHaveBeenCalled();
      });

      it('records FAILED when the authorization was revoked', async () => {
        const { row, execute } = await leaveUnknown();
        const authorization = await chain.getAuthorization('prq_chain');
        jest
          .spyOn(chain, 'getAuthorization')
          .mockResolvedValue({ ...authorization, status: 3 });

        const resolved = await reconcile(row.id);

        expect(resolved.status).toBe(TransactionStatuses.FAILED);
        expect(resolved.failureDetail).toContain('revoked');
        expect(execute).not.toHaveBeenCalled();
      });

      it('leaves the payment unresolved while it can still happen', async () => {
        const { row, execute } = await leaveUnknown();

        const resolved = await reconcile(row.id);

        expect(resolved.status).toBe(TransactionStatuses.UNCERTAIN);
        expect(execute).not.toHaveBeenCalled();
        await expectUntouched();
      });

      it('leaves the payment unresolved when the chain cannot be read', async () => {
        const { row } = await leaveUnknown();
        jest
          .spyOn(chain, 'getAuthorization')
          .mockRejectedValue(new Error('rpc down'));

        const resolved = await reconcile(row.id);

        expect(resolved.status).toBe(TransactionStatuses.UNCERTAIN);
        await expectUntouched();
      });

      it('resolves a payment left SUBMITTED', async () => {
        jest.spyOn(chain, 'isReadyForSettlement').mockResolvedValueOnce(false);
        await expect(settle()).rejects.toMatchObject({
          code: ErrorCodes.PAYMENT_MANAGER_DENIED,
        });
        const stuck = await transactions.findByPaymentRequestId('prq_chain');
        expect(stuck?.status).toBe(TransactionStatuses.SUBMITTED);
        passExpiry();

        const resolved = await reconcile(stuck!.id);

        expect(resolved.status).toBe(TransactionStatuses.FAILED);
        expect(budget.release).toHaveBeenCalledWith('prq_chain');
      });

      it('refuses a payment that was never submitted', async () => {
        const created = await transactions.create({
          workspaceId,
          agentId: 'agt_1',
          paymentRequestId: 'prq_chain',
          amountBaseUnits: '50000',
          asset: 'USDC',
          network: 'eip155:84532',
          providerId: 'prov_1',
          createdBySubject: userSubject,
          correlationId: null,
        });

        await expect(reconcile(created.id)).rejects.toMatchObject({
          code: ErrorCodes.TRANSACTION_INVALID_TRANSITION,
        });
      });

      it('changes nothing for a payment that already finished', async () => {
        chain.fundVault('agt_1', 80_000n);
        const row = await settle();
        budget.commit.mockClear();

        const again = await reconcile(row.id);

        expect(again.status).toBe(TransactionStatuses.SETTLED);
        expect(budget.commit).not.toHaveBeenCalled();
      });

      it('keeps the reconciled result when a slow settlement finishes later', async () => {
        chain.fundVault('agt_1', 80_000n);
        const pay = chain.executePayment.bind(chain);
        jest
          .spyOn(chain, 'executePayment')
          .mockImplementationOnce(async (...args) => {
            await pay(...args);
            const stuck =
              await transactions.findByPaymentRequestId('prq_chain');
            await reconcile(stuck!.id);
            throw new ChainUncertainError('Receipt timeout', txHash);
          });

        const row = await settle();

        expect(row.status).toBe(TransactionStatuses.SETTLED);
        expect(budget.commit).toHaveBeenCalledTimes(1);
      });
    });
  });

  it('the sweep does nothing when the adapter keeps no record', async () => {
    await expect(service.reconcileStuck(new Date())).resolves.toBeUndefined();
  });

  it('cannot reconcile when the payment adapter keeps no record', async () => {
    const created = await transactions.create({
      workspaceId,
      agentId: 'agt_1',
      paymentRequestId: 'prq_stuck',
      amountBaseUnits: '1000',
      asset: 'USDC',
      network: 'eip155:84532',
      providerId: 'prov_1',
      createdBySubject: userSubject,
      correlationId: null,
    });
    await transactions.markSubmitted(created.id, now);

    await expect(
      service.reconcile({
        workspaceId,
        userSubject,
        transactionId: created.id,
      }),
    ).rejects.toMatchObject({
      code: ErrorCodes.PAYMENT_RECONCILIATION_UNAVAILABLE,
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
      payToSnapshot: null,
      evaluatedAt: now,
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
      payToSnapshot: null,
      evaluatedAt: now,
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
