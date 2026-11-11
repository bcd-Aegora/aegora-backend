import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../infrastructure/database/database.module';
import { ApprovalsModule } from '../approvals/approvals.module';
import { WorkspaceAccessModule } from '../identity/workspace-access.module';
import { PrismaSettlementContextAdapter } from './infrastructure/prisma-settlement-context.adapter';
import { PrismaTransactionRepository } from './infrastructure/prisma-transaction.repository';
import { StubPaymentAdapter } from './infrastructure/stub-payment.adapter';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';
import { PAYMENT_PORT } from './ports/payment.port';
import { SETTLEMENT_CONTEXT_PORT } from './ports/settlement-context.port';
import { TRANSACTION_REPOSITORY } from './ports/transaction.repository';

@Module({
  imports: [DatabaseModule, WorkspaceAccessModule, ApprovalsModule],
  controllers: [PaymentsController],
  providers: [
    PaymentsService,
    PrismaTransactionRepository,
    PrismaSettlementContextAdapter,
    StubPaymentAdapter,
    {
      provide: TRANSACTION_REPOSITORY,
      useExisting: PrismaTransactionRepository,
    },
    {
      provide: SETTLEMENT_CONTEXT_PORT,
      useExisting: PrismaSettlementContextAdapter,
    },
    {
      provide: PAYMENT_PORT,
      useExisting: StubPaymentAdapter,
    },
  ],
  exports: [PaymentsService],
})
export class PaymentsModule {}
