import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DatabaseModule } from '../../infrastructure/database/database.module';
import { ApprovalsModule } from '../approvals/approvals.module';
import { WorkspaceAccessModule } from '../identity/workspace-access.module';
import { ProvidersModule } from '../providers/providers.module';
import { ReceiptsModule } from '../receipts/receipts.module';
import { RiskModule } from '../risk/risk.module';
import { CatalogPayToResolver } from './infrastructure/catalog-payto.resolver';
import { InProcessPaymentManagerAdapter } from './infrastructure/in-process-payment-manager.adapter';
import { PrismaPaymentAuthorizationRepository } from './infrastructure/prisma-payment-authorization.repository';
import { PrismaSettlementContextAdapter } from './infrastructure/prisma-settlement-context.adapter';
import { PrismaTransactionRepository } from './infrastructure/prisma-transaction.repository';
import { RpcPaymentManagerAdapter } from './infrastructure/rpc-payment-manager.adapter';
import { StaticAssetAddressResolver } from './infrastructure/static-payto.resolver';
import { StubPaymentAdapter } from './infrastructure/stub-payment.adapter';
import { X402SandboxPaymentAdapter } from './infrastructure/x402-sandbox-payment.adapter';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';
import { PAYMENT_AUTHORIZATION_PORT } from './ports/payment-authorization.port';
import { PAYMENT_MANAGER_PORT } from './ports/payment-manager.port';
import { PAYMENT_PORT } from './ports/payment.port';
import {
  ASSET_ADDRESS_RESOLVER_PORT,
  PAYTO_RESOLVER_PORT,
} from './ports/payto.resolver.port';
import { SETTLEMENT_CONTEXT_PORT } from './ports/settlement-context.port';
import { TRANSACTION_REPOSITORY } from './ports/transaction.repository';

@Module({
  imports: [
    DatabaseModule,
    WorkspaceAccessModule,
    ApprovalsModule,
    ProvidersModule,
    RiskModule,
    ReceiptsModule,
  ],
  controllers: [PaymentsController],
  providers: [
    PaymentsService,
    PrismaTransactionRepository,
    PrismaSettlementContextAdapter,
    PrismaPaymentAuthorizationRepository,
    InProcessPaymentManagerAdapter,
    RpcPaymentManagerAdapter,
    CatalogPayToResolver,
    StaticAssetAddressResolver,
    StubPaymentAdapter,
    X402SandboxPaymentAdapter,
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
      ) => {
        const mode = (config.get<string>('PAYMENT_MANAGER_MODE') ?? 'inprocess')
          .trim()
          .toLowerCase();
        return mode === 'rpc' ? rpc : inprocess;
      },
      inject: [
        ConfigService,
        InProcessPaymentManagerAdapter,
        RpcPaymentManagerAdapter,
      ],
    },
    {
      provide: PAYMENT_PORT,
      useFactory: (
        config: ConfigService,
        stub: StubPaymentAdapter,
        x402: X402SandboxPaymentAdapter,
      ) => {
        const adapter = (config.get<string>('PAYMENT_ADAPTER') ?? 'stub')
          .trim()
          .toLowerCase();
        return adapter === 'x402' ? x402 : stub;
      },
      inject: [ConfigService, StubPaymentAdapter, X402SandboxPaymentAdapter],
    },
  ],
  exports: [PaymentsService],
})
export class PaymentsModule {}
