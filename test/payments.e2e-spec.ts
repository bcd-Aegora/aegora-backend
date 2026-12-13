import { INestApplication, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { providerTrustSnapshot } from '../src/modules/policies/domain/evaluate-policy';
import { configureApp } from '../src/app/http/configure-app';
import { ErrorCodes } from '../src/app/errors/error-codes';
import { AgentsController } from '../src/modules/agents/agents.controller';
import { AgentsService } from '../src/modules/agents/agents.service';
import { InMemoryAgentRepository } from '../src/modules/agents/infrastructure/in-memory-agent.repository';
import { AGENT_REPOSITORY } from '../src/modules/agents/ports/agent.repository';
import { RecordingChainSyncAdapter } from '../src/modules/chain-sync/infrastructure/recording-chain-sync.adapter';
import { NoRegistryRequired } from '../src/modules/payments/infrastructure/registry-readiness.adapters';
import { REGISTRY_READINESS_PORT } from '../src/modules/payments/ports/registry-readiness.port';
import { CHAIN_SYNC_PORT } from '../src/modules/chain-sync/ports/chain-sync.port';
import { InMemoryApprovalRepository } from '../src/modules/approvals/infrastructure/in-memory-approval.repository';
import { APPROVAL_REPOSITORY } from '../src/modules/approvals/ports/approval.repository';
import { InMemoryWorkspaceAccess } from '../src/modules/identity/in-memory-workspace-access';
import { OidcAuthGuard } from '../src/modules/identity/oidc-auth.guard';
import { WORKSPACE_ACCESS } from '../src/modules/identity/ports/workspace-access.port';
import { TOKEN_VERIFIER } from '../src/modules/identity/token-verifier.port';
import { InMemoryPaymentAuthorizationRepository } from '../src/modules/payments/infrastructure/in-memory-payment-authorization.repository';
import { InMemoryTransactionRepository } from '../src/modules/payments/infrastructure/in-memory-transaction.repository';
import { InMemorySettlementContext } from '../src/modules/payments/infrastructure/in-memory-settlement-context';
import { InProcessPaymentManagerAdapter } from '../src/modules/payments/infrastructure/in-process-payment-manager.adapter';
import { CatalogPayToResolver } from '../src/modules/payments/infrastructure/catalog-payto.resolver';
import { ServiceGovernanceStateAdapter } from '../src/modules/payments/infrastructure/service-governance-state.adapter';
import { GOVERNANCE_STATE_PORT } from '../src/modules/payments/ports/governance-state.port';
import { InMemoryIncidentAdapter } from '../src/modules/risk/infrastructure/in-memory-incident.adapter';
import { INCIDENT_PORT } from '../src/modules/risk/ports/incident.port';
import { StaticAssetAddressResolver } from '../src/modules/payments/infrastructure/static-payto.resolver';
import { StubPaymentAdapter } from '../src/modules/payments/infrastructure/stub-payment.adapter';
import { PaymentsController } from '../src/modules/payments/payments.controller';
import { PaymentsService } from '../src/modules/payments/payments.service';
import { X402ServicesService } from '../src/modules/payments/x402-services.service';
import { PAYMENT_AUTHORIZATION_PORT } from '../src/modules/payments/ports/payment-authorization.port';
import { PAYMENT_MANAGER_PORT } from '../src/modules/payments/ports/payment-manager.port';
import { PAYMENT_PORT } from '../src/modules/payments/ports/payment.port';
import {
  ASSET_ADDRESS_RESOLVER_PORT,
  PAYTO_RESOLVER_PORT,
} from '../src/modules/payments/ports/payto.resolver.port';
import { InMemoryProviderRepository } from '../src/modules/providers/infrastructure/in-memory-provider.repository';
import { InMemoryServiceMetricsAdapter } from '../src/modules/providers/infrastructure/in-memory-service-metrics.adapter';
import { PROVIDER_REPOSITORY } from '../src/modules/providers/ports/provider.repository';
import { SERVICE_METRICS_PORT } from '../src/modules/providers/ports/service-metrics.port';
import { ProvidersService } from '../src/modules/providers/providers.service';
import { SETTLEMENT_CONTEXT_PORT } from '../src/modules/payments/ports/settlement-context.port';
import { TRANSACTION_REPOSITORY } from '../src/modules/payments/ports/transaction.repository';
import { InMemoryReceiptRepository } from '../src/modules/receipts/infrastructure/in-memory-receipt.repository';
import { InProcessEvidenceAnchorAdapter } from '../src/modules/receipts/infrastructure/in-process-evidence-anchor.adapter';
import { EVIDENCE_ANCHOR_PORT } from '../src/modules/receipts/ports/evidence-anchor.port';
import { RECEIPT_REPOSITORY } from '../src/modules/receipts/ports/receipt.repository';
import { ReceiptsController } from '../src/modules/receipts/receipts.controller';
import { ReceiptsService } from '../src/modules/receipts/receipts.service';
import { ConfigModule } from '@nestjs/config';
import { InMemoryPolicyRepository } from '../src/modules/policies/infrastructure/in-memory-policy.repository';
import { PoliciesController } from '../src/modules/policies/policies.controller';
import { PoliciesService } from '../src/modules/policies/policies.service';
import { POLICY_REPOSITORY } from '../src/modules/policies/ports/policy.repository';
import { InMemoryPreflightDecisionRepository } from '../src/modules/preflight/infrastructure/in-memory-preflight-decision.repository';
import { StubRiskAdapter } from '../src/modules/preflight/infrastructure/stub-risk.adapter';
import { StubTrustAdapter } from '../src/modules/preflight/infrastructure/stub-trust.adapter';
import { PreflightController } from '../src/modules/preflight/preflight.controller';
import { PreflightService } from '../src/modules/preflight/preflight.service';
import { PREFLIGHT_DECISION_REPOSITORY } from '../src/modules/preflight/ports/preflight-decision.repository';
import { RISK_PORT } from '../src/modules/preflight/ports/risk.port';
import { TRUST_PORT } from '../src/modules/preflight/ports/trust.port';
import { Decisions } from '../src/modules/policies/domain/decision';

const workspaceId = 'ws_demo';
const authState = { subject: 'user-1' };

const sampleRules = {
  dailyBudgetBaseUnits: '1000000',
  perTransactionMaxBaseUnits: '250000',
  approvalThresholdBaseUnits: '100000',
  allowedAssets: ['USDC'],
  allowedNetworks: ['eip155:84532'],
  allowedCategories: ['data'],
  velocityLimitPerHour: 20,
};

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true })],
  controllers: [
    AgentsController,
    PoliciesController,
    PreflightController,
    PaymentsController,
    ReceiptsController,
  ],
  providers: [
    AgentsService,
    PoliciesService,
    PreflightService,
    PaymentsService,
    { provide: X402ServicesService, useValue: {} },
    ReceiptsService,
    RecordingChainSyncAdapter,
    { provide: CHAIN_SYNC_PORT, useExisting: RecordingChainSyncAdapter },
    // In-process payments: no on-chain Registry to wait for.
    { provide: REGISTRY_READINESS_PORT, useClass: NoRegistryRequired },
    InMemoryAgentRepository,
    InMemoryPolicyRepository,
    InMemoryPreflightDecisionRepository,
    InMemoryApprovalRepository,
    InMemoryTransactionRepository,
    InMemorySettlementContext,
    InMemoryPaymentAuthorizationRepository,
    InMemoryReceiptRepository,
    InProcessEvidenceAnchorAdapter,
    InProcessPaymentManagerAdapter,
    InMemoryProviderRepository,
    InMemoryServiceMetricsAdapter,
    ProvidersService,
    CatalogPayToResolver,
    StaticAssetAddressResolver,
    InMemoryWorkspaceAccess,
    InMemoryIncidentAdapter,
    ServiceGovernanceStateAdapter,
    { provide: INCIDENT_PORT, useExisting: InMemoryIncidentAdapter },
    {
      provide: GOVERNANCE_STATE_PORT,
      useExisting: ServiceGovernanceStateAdapter,
    },
    StubTrustAdapter,
    StubRiskAdapter,
    StubPaymentAdapter,
    { provide: AGENT_REPOSITORY, useExisting: InMemoryAgentRepository },
    { provide: POLICY_REPOSITORY, useExisting: InMemoryPolicyRepository },
    {
      provide: PREFLIGHT_DECISION_REPOSITORY,
      useExisting: InMemoryPreflightDecisionRepository,
    },
    { provide: APPROVAL_REPOSITORY, useExisting: InMemoryApprovalRepository },
    {
      provide: TRANSACTION_REPOSITORY,
      useExisting: InMemoryTransactionRepository,
    },
    {
      provide: SETTLEMENT_CONTEXT_PORT,
      useExisting: InMemorySettlementContext,
    },
    {
      provide: PAYMENT_AUTHORIZATION_PORT,
      useExisting: InMemoryPaymentAuthorizationRepository,
    },
    {
      provide: PAYMENT_MANAGER_PORT,
      useExisting: InProcessPaymentManagerAdapter,
    },
    {
      provide: PROVIDER_REPOSITORY,
      useExisting: InMemoryProviderRepository,
    },
    {
      provide: SERVICE_METRICS_PORT,
      useExisting: InMemoryServiceMetricsAdapter,
    },
    { provide: PAYTO_RESOLVER_PORT, useExisting: CatalogPayToResolver },
    {
      provide: ASSET_ADDRESS_RESOLVER_PORT,
      useExisting: StaticAssetAddressResolver,
    },
    { provide: WORKSPACE_ACCESS, useExisting: InMemoryWorkspaceAccess },
    { provide: RECEIPT_REPOSITORY, useExisting: InMemoryReceiptRepository },
    {
      provide: EVIDENCE_ANCHOR_PORT,
      useExisting: InProcessEvidenceAnchorAdapter,
    },
    { provide: TRUST_PORT, useExisting: StubTrustAdapter },
    { provide: RISK_PORT, useExisting: StubRiskAdapter },
    { provide: PAYMENT_PORT, useExisting: StubPaymentAdapter },
    {
      provide: TOKEN_VERIFIER,
      useValue: {
        verify: () => Promise.resolve({ subject: authState.subject }),
      },
    },
    { provide: APP_GUARD, useClass: OidcAuthGuard },
  ],
})
class PaymentsHttpTestModule {}

describe('Payments API (e2e)', () => {
  let app: INestApplication<App>;
  let workspaceAccess: InMemoryWorkspaceAccess;
  let settlementContexts: InMemorySettlementContext;
  let agentId: string;

  beforeEach(async () => {
    authState.subject = 'user-1';
    const moduleRef = await Test.createTestingModule({
      imports: [PaymentsHttpTestModule],
    }).compile();

    workspaceAccess = moduleRef.get(InMemoryWorkspaceAccess);
    settlementContexts = moduleRef.get(InMemorySettlementContext);
    workspaceAccess.clear();
    settlementContexts.clear();
    workspaceAccess.seed({
      workspaceId,
      userSubject: 'user-1',
      role: 'OWNER',
    });

    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();

    const agent = await request(app.getHttpServer())
      .post('/v1/agents')
      .set('authorization', 'Bearer test-token')
      .set('x-workspace-id', workspaceId)
      .send({ name: 'ResearchBot' })
      .expect(201);
    agentId = agent.body.id;

    await request(app.getHttpServer())
      .post(`/v1/agents/${agentId}/policies`)
      .set('authorization', 'Bearer test-token')
      .set('x-workspace-id', workspaceId)
      .send({ rules: sampleRules })
      .expect(201);
  });

  afterEach(async () => {
    await app.close();
  });

  it('settles an ALLOW preflight and is idempotent', async () => {
    const preflight = await request(app.getHttpServer())
      .post('/v1/preflight')
      .set('authorization', 'Bearer test-token')
      .set('x-workspace-id', workspaceId)
      .send({
        agentId,
        idempotencyKey: 'e2e-pay-allow-001',
        amountBaseUnits: '50000',
        asset: 'USDC',
        network: 'eip155:84532',
        providerId: 'prov_1',
        category: 'data',
      })
      .expect(201);

    expect(preflight.body.decision).toBe('ALLOW');

    settlementContexts.seed({
      paymentRequestId: preflight.body.requestId,
      workspaceId,
      agentId,
      amountBaseUnits: '50000',
      asset: 'USDC',
      network: 'eip155:84532',
      providerId: 'prov_1',
      category: 'data',
      payToSnapshot: null,
      evaluatedAt: new Date(),
      requestFingerprint: 'fp_test',
      decision: Decisions.ALLOW,
      reasonCodes: [],
      policyVersion: preflight.body.policyVersion,
      policyHash: preflight.body.policyHash,
      approvalId: null,
      correlationId: preflight.body.correlationId,
    });

    const first = await request(app.getHttpServer())
      .post('/v1/payments/settle')
      .set('authorization', 'Bearer test-token')
      .set('x-workspace-id', workspaceId)
      .send({ paymentRequestId: preflight.body.requestId })
      .expect(201);

    expect(first.body.status).toBe('SETTLED');
    expect(first.body.settlementReference).toMatch(/^stub:/);

    const second = await request(app.getHttpServer())
      .post('/v1/payments/settle')
      .set('authorization', 'Bearer test-token')
      .set('x-workspace-id', workspaceId)
      .send({ paymentRequestId: preflight.body.requestId })
      .expect(201);

    expect(second.body.id).toBe(first.body.id);

    await request(app.getHttpServer())
      .get(`/v1/payments/transactions/${first.body.id}`)
      .set('authorization', 'Bearer test-token')
      .set('x-workspace-id', workspaceId)
      .expect(200)
      .expect(({ body }) => {
        expect(body.id).toBe(first.body.id);
        expect(body.status).toBe('SETTLED');
      });

    await request(app.getHttpServer())
      .get('/v1/payments/transactions')
      .set('authorization', 'Bearer test-token')
      .set('x-workspace-id', workspaceId)
      .expect(200)
      .expect(({ body }) => {
        expect(Array.isArray(body)).toBe(true);
        expect(
          body.some((row: { id: string }) => row.id === first.body.id),
        ).toBe(true);
      });

    const receipt = await request(app.getHttpServer())
      .get(`/v1/receipts/by-payment-request/${preflight.body.requestId}`)
      .set('authorization', 'Bearer test-token')
      .set('x-workspace-id', workspaceId)
      .expect(200);

    expect(receipt.body.transactionId).toBe(first.body.id);
    expect(receipt.body.receiptHash).toMatch(/^[a-f0-9]{64}$/);
    expect(receipt.body.requestFingerprint).toBe('fp_test');
    expect(receipt.body.anchorStatus).toBe('ANCHORED');
    expect(receipt.body.anchorReference).toBe(
      `inprocess:${receipt.body.receiptHash}`,
    );
  });

  it('refuses settlement for BLOCK decisions', async () => {
    settlementContexts.seed({
      paymentRequestId: 'prq_block_e2e',
      workspaceId,
      agentId,
      amountBaseUnits: '50000',
      asset: 'USDC',
      network: 'eip155:84532',
      providerId: 'prov_1',
      category: 'data',
      payToSnapshot: null,
      evaluatedAt: new Date(),
      requestFingerprint: 'fp_test',
      decision: Decisions.BLOCK,
      reasonCodes: [],
      policyVersion: 1,
      policyHash: 'hash',
      approvalId: null,
      correlationId: null,
    });

    await request(app.getHttpServer())
      .post('/v1/payments/settle')
      .set('authorization', 'Bearer test-token')
      .set('x-workspace-id', workspaceId)
      .send({ paymentRequestId: 'prq_block_e2e' })
      .expect(409)
      .expect(({ body }) => {
        expect(body.error.code).toBe(ErrorCodes.PAYMENT_SETTLEMENT_DENIED);
      });
  });

  it('refuses to pay an ALLOW once the agent is paused', async () => {
    const preflight = await request(app.getHttpServer())
      .post('/v1/preflight')
      .set('authorization', 'Bearer test-token')
      .set('x-workspace-id', workspaceId)
      .send({
        agentId,
        idempotencyKey: 'e2e-pay-paused-001',
        amountBaseUnits: '50000',
        asset: 'USDC',
        network: 'eip155:84532',
        providerId: 'prov_1',
        category: 'data',
      })
      .expect(201);
    expect(preflight.body.decision).toBe('ALLOW');

    settlementContexts.seed({
      paymentRequestId: preflight.body.requestId,
      workspaceId,
      agentId,
      amountBaseUnits: '50000',
      asset: 'USDC',
      network: 'eip155:84532',
      providerId: 'prov_1',
      category: 'data',
      payToSnapshot: null,
      evaluatedAt: new Date(preflight.body.evaluatedAt),
      requestFingerprint: 'fp_test',
      decision: Decisions.ALLOW,
      reasonCodes: [],
      policyVersion: preflight.body.policyVersion,
      policyHash: preflight.body.policyHash,
      approvalId: null,
      correlationId: preflight.body.correlationId,
    });

    await request(app.getHttpServer())
      .post(`/v1/agents/${agentId}/pause`)
      .set('authorization', 'Bearer test-token')
      .set('x-workspace-id', workspaceId)
      .expect((res) => expect(res.status).toBeLessThan(300));

    await request(app.getHttpServer())
      .post('/v1/payments/settle')
      .set('authorization', 'Bearer test-token')
      .set('x-workspace-id', workspaceId)
      .send({ paymentRequestId: preflight.body.requestId })
      .expect(409)
      .expect(({ body }) => {
        expect(body.error.code).toBe(ErrorCodes.PAYMENT_SETTLEMENT_DENIED);
      });
  });

  it('refuses to pay once the provider is no longer verified', async () => {
    const preflight = await request(app.getHttpServer())
      .post('/v1/preflight')
      .set('authorization', 'Bearer test-token')
      .set('x-workspace-id', workspaceId)
      .send({
        agentId,
        idempotencyKey: 'e2e-pay-unverified-001',
        amountBaseUnits: '50000',
        asset: 'USDC',
        network: 'eip155:84532',
        providerId: 'prov_1',
        category: 'data',
      })
      .expect(201);
    expect(preflight.body.decision).toBe('ALLOW');

    settlementContexts.seed({
      paymentRequestId: preflight.body.requestId,
      workspaceId,
      agentId,
      amountBaseUnits: '50000',
      asset: 'USDC',
      network: 'eip155:84532',
      providerId: 'prov_1',
      category: 'data',
      payToSnapshot: null,
      evaluatedAt: new Date(preflight.body.evaluatedAt),
      requestFingerprint: 'fp_test',
      decision: Decisions.ALLOW,
      reasonCodes: [],
      policyVersion: preflight.body.policyVersion,
      policyHash: preflight.body.policyHash,
      approvalId: null,
      correlationId: preflight.body.correlationId,
    });

    const trust = jest
      .spyOn(app.get(StubTrustAdapter), 'getProviderTrust')
      .mockResolvedValue(providerTrustSnapshot());

    await request(app.getHttpServer())
      .post('/v1/payments/settle')
      .set('authorization', 'Bearer test-token')
      .set('x-workspace-id', workspaceId)
      .send({ paymentRequestId: preflight.body.requestId })
      .expect(409)
      .expect(({ body }) => {
        expect(body.error.code).toBe(ErrorCodes.PAYMENT_SETTLEMENT_DENIED);
      });
    expect(trust).toHaveBeenCalledWith({ workspaceId, providerId: 'prov_1' });
  });

  it('rejects REVIEWER settlement attempts', async () => {
    workspaceAccess.seed({
      workspaceId,
      userSubject: 'reviewer-1',
      role: 'REVIEWER',
    });
    authState.subject = 'reviewer-1';

    settlementContexts.seed({
      paymentRequestId: 'prq_role_e2e',
      workspaceId,
      agentId,
      amountBaseUnits: '1000',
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
      policyHash: 'hash',
      approvalId: null,
      correlationId: null,
    });

    await request(app.getHttpServer())
      .post('/v1/payments/settle')
      .set('authorization', 'Bearer test-token')
      .set('x-workspace-id', workspaceId)
      .send({ paymentRequestId: 'prq_role_e2e' })
      .expect(403)
      .expect(({ body }) => {
        expect(body.error.code).toBe(ErrorCodes.WORKSPACE_ROLE_DENIED);
      });
  });

  it('reports that the stub adapter cannot reconcile a stuck payment', async () => {
    const transactions = app.get(InMemoryTransactionRepository);
    const stuck = await transactions.create({
      workspaceId,
      agentId,
      paymentRequestId: 'prq_stuck_e2e',
      amountBaseUnits: '1000',
      asset: 'USDC',
      network: 'eip155:84532',
      providerId: 'prov_1',
      createdBySubject: 'user-1',
      correlationId: null,
    });
    await transactions.markSubmitted(stuck.id, new Date());
    const reconcile = () =>
      request(app.getHttpServer())
        .post(`/v1/payments/transactions/${stuck.id}/reconcile`)
        .set('authorization', 'Bearer test-token')
        .set('x-workspace-id', workspaceId);

    await reconcile()
      .expect(409)
      .expect(({ body }) => {
        expect(body.error.code).toBe(
          ErrorCodes.PAYMENT_RECONCILIATION_UNAVAILABLE,
        );
      });

    workspaceAccess.seed({
      workspaceId,
      userSubject: 'reviewer-1',
      role: 'REVIEWER',
    });
    authState.subject = 'reviewer-1';
    await reconcile().expect(403);
  });
});
