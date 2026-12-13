import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ChainSyncModule } from '../chain-sync/chain-sync.module';
import { BlockchainModule } from '../../infrastructure/blockchain/blockchain.module';
import { DatabaseModule } from '../../infrastructure/database/database.module';
import { AgentsModule } from '../agents/agents.module';
import { ApprovalsModule } from '../approvals/approvals.module';
import { WorkspaceAccessModule } from '../identity/workspace-access.module';
import { PoliciesModule } from '../policies/policies.module';
import { PreflightModule } from '../preflight/preflight.module';
import { ProvidersModule } from '../providers/providers.module';
import { ReceiptsModule } from '../receipts/receipts.module';
import { RiskModule } from '../risk/risk.module';
import { CatalogPayToResolver } from './infrastructure/catalog-payto.resolver';
import { InProcessPaymentManagerAdapter } from './infrastructure/in-process-payment-manager.adapter';
import { PrismaApprovalEvidenceReader } from './infrastructure/prisma-approval-evidence.reader';
import { PrismaPaymentAuthorizationRepository } from './infrastructure/prisma-payment-authorization.repository';
import { PrismaSettlementContextAdapter } from './infrastructure/prisma-settlement-context.adapter';
import { PrismaTransactionRepository } from './infrastructure/prisma-transaction.repository';
import { PaymentV2Gateway } from './infrastructure/payment-v2.gateway';
import { RpcPaymentManagerAdapter } from './infrastructure/rpc-payment-manager.adapter';
import { RpcV2PaymentManagerAdapter } from './infrastructure/rpc-v2-payment-manager.adapter';
import { ServiceGovernanceStateAdapter } from './infrastructure/service-governance-state.adapter';
import { StaticAssetAddressResolver } from './infrastructure/static-payto.resolver';
import {
  ChainSyncRegistryReadiness,
  NoRegistryRequired,
} from './infrastructure/registry-readiness.adapters';
import { StubPaymentAdapter } from './infrastructure/stub-payment.adapter';
import { ChainSyncVaultRefill } from './infrastructure/vault-refill.adapter';
import { VaultPaymentAdapter } from './infrastructure/vault-payment.adapter';
import { VaultV2PaymentAdapter } from './infrastructure/vault-v2-payment.adapter';
import { X402SandboxPaymentAdapter } from './infrastructure/x402-sandbox-payment.adapter';
import {
  PAYMENT_RECONCILE_QUEUE,
  PaymentReconcileProcessor,
  PaymentReconcileScheduler,
} from './payment-reconcile';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';
import { APPROVAL_EVIDENCE_READER } from './ports/approval-evidence.port';
import { GOVERNANCE_STATE_PORT } from './ports/governance-state.port';
import { PAYMENT_AUTHORIZATION_PORT } from './ports/payment-authorization.port';
import { PAYMENT_MANAGER_PORT } from './ports/payment-manager.port';
import { PAYMENT_PORT } from './ports/payment.port';
import {
  ASSET_ADDRESS_RESOLVER_PORT,
  PAYTO_RESOLVER_PORT,
} from './ports/payto.resolver.port';
import { REGISTRY_READINESS_PORT } from './ports/registry-readiness.port';
import { VAULT_REFILL_PORT } from './ports/vault-refill.port';
import { SETTLEMENT_CONTEXT_PORT } from './ports/settlement-context.port';
import { TRANSACTION_REPOSITORY } from './ports/transaction.repository';
import { WalletsModule } from '../wallets/wallets.module';

@Module({
  imports: [
    BlockchainModule,
    ChainSyncModule,
    DatabaseModule,
    WorkspaceAccessModule,
    ApprovalsModule,
    WalletsModule,
    ProvidersModule,
    RiskModule,
    ReceiptsModule,
    AgentsModule,
    PoliciesModule,
    PreflightModule,
    BullModule.registerQueue({ name: PAYMENT_RECONCILE_QUEUE }),
  ],
  controllers: [PaymentsController],
  providers: [
    PaymentsService,
    PaymentReconcileScheduler,
    PaymentReconcileProcessor,
    PrismaApprovalEvidenceReader,
    {
      provide: APPROVAL_EVIDENCE_READER,
      useExisting: PrismaApprovalEvidenceReader,
    },
    PrismaTransactionRepository,
    PrismaSettlementContextAdapter,
    PrismaPaymentAuthorizationRepository,
    InProcessPaymentManagerAdapter,
    RpcPaymentManagerAdapter,
    PaymentV2Gateway,
    RpcV2PaymentManagerAdapter,
    VaultV2PaymentAdapter,
    CatalogPayToResolver,
    StaticAssetAddressResolver,
    StubPaymentAdapter,
    X402SandboxPaymentAdapter,
    VaultPaymentAdapter,
    ServiceGovernanceStateAdapter,
    ChainSyncRegistryReadiness,
    NoRegistryRequired,
    { provide: VAULT_REFILL_PORT, useClass: ChainSyncVaultRefill },
    {
      provide: REGISTRY_READINESS_PORT,
      useFactory: (
        config: ConfigService,
        chainSync: ChainSyncRegistryReadiness,
        none: NoRegistryRequired,
      ) =>
        (config.get<string>('PAYMENT_MANAGER_MODE') ?? '')
          .trim()
          .toLowerCase() === 'rpc-v2'
          ? chainSync
          : none,
      inject: [ConfigService, ChainSyncRegistryReadiness, NoRegistryRequired],
    },
    {
      provide: GOVERNANCE_STATE_PORT,
      useExisting: ServiceGovernanceStateAdapter,
    },
    {
      provide: TRANSACTION_REPOSITORY,
      useExisting: PrismaTransactionRepository,
    },
    {
      provide: SETTLEMENT_CONTEXT_PORT,
      useExisting: PrismaSettlementContextAdapter,
    },
    {
      provide: PAYMENT_AUTHORIZATION_PORT,
      useExisting: PrismaPaymentAuthorizationRepository,
    },
    {
      provide: PAYTO_RESOLVER_PORT,
      useExisting: CatalogPayToResolver,
    },
    {
      provide: ASSET_ADDRESS_RESOLVER_PORT,
      useExisting: StaticAssetAddressResolver,
    },
    {
      provide: PAYMENT_MANAGER_PORT,
      useFactory: (
        config: ConfigService,
        inprocess: InProcessPaymentManagerAdapter,
        rpc: RpcPaymentManagerAdapter,
        rpcV2: RpcV2PaymentManagerAdapter,
      ) => {
        const mode = (config.get<string>('PAYMENT_MANAGER_MODE') ?? 'inprocess')
          .trim()
          .toLowerCase();
        if (mode === 'rpc-v2') return rpcV2;
        return mode === 'rpc' ? rpc : inprocess;
      },
      inject: [
        ConfigService,
        InProcessPaymentManagerAdapter,
        RpcPaymentManagerAdapter,
        RpcV2PaymentManagerAdapter,
      ],
    },
    {
      provide: PAYMENT_PORT,
      useFactory: (
        config: ConfigService,
        stub: StubPaymentAdapter,
        x402: X402SandboxPaymentAdapter,
        vault: VaultPaymentAdapter,
        vaultV2: VaultV2PaymentAdapter,
      ) => {
        // On chain, the SpendVault transfer is the payment: no other adapter
        // may pay, or the provider would be paid twice.
        const managerMode = (
          config.get<string>('PAYMENT_MANAGER_MODE') ?? 'inprocess'
        )
          .trim()
          .toLowerCase();
        if (managerMode === 'rpc') return vault;
        if (managerMode === 'rpc-v2') return vaultV2;
        const adapter = (config.get<string>('PAYMENT_ADAPTER') ?? 'stub')
          .trim()
          .toLowerCase();
        return adapter === 'x402' ? x402 : stub;
      },
      inject: [
        ConfigService,
        StubPaymentAdapter,
        X402SandboxPaymentAdapter,
        VaultPaymentAdapter,
        VaultV2PaymentAdapter,
      ],
    },
  ],
  exports: [PaymentsService],
})
export class PaymentsModule {}
