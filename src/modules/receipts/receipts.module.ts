import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../infrastructure/database/database.module';
import { WorkspaceAccessModule } from '../identity/workspace-access.module';
import { PrismaReceiptRepository } from './infrastructure/prisma-receipt.repository';
import { RECEIPT_REPOSITORY } from './ports/receipt.repository';
import { ReceiptsController } from './receipts.controller';
import { ReceiptsService } from './receipts.service';

@Module({
  imports: [DatabaseModule, WorkspaceAccessModule],
  controllers: [ReceiptsController],
  providers: [
    ReceiptsService,
    PrismaReceiptRepository,
    { provide: RECEIPT_REPOSITORY, useExisting: PrismaReceiptRepository },
  ],
  exports: [ReceiptsService, RECEIPT_REPOSITORY],
})
export class ReceiptsModule {}
