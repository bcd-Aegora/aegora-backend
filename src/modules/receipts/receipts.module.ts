import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DatabaseModule } from '../../infrastructure/database/database.module';
import { WorkspaceAccessModule } from '../identity/workspace-access.module';
import { InProcessEvidenceAnchorAdapter } from './infrastructure/in-process-evidence-anchor.adapter';
import { OffEvidenceAnchorAdapter } from './infrastructure/off-evidence-anchor.adapter';
import { PrismaReceiptRepository } from './infrastructure/prisma-receipt.repository';
import { RpcEvidenceAnchorAdapter } from './infrastructure/rpc-evidence-anchor.adapter';
import { RpcEvidenceAnchorV2Adapter } from './infrastructure/rpc-evidence-anchor-v2.adapter';
import { EVIDENCE_ANCHOR_PORT } from './ports/evidence-anchor.port';
import { RECEIPT_REPOSITORY } from './ports/receipt.repository';
import { ReceiptsController } from './receipts.controller';
import { ReceiptsService } from './receipts.service';

@Module({
  imports: [DatabaseModule, WorkspaceAccessModule],
  controllers: [ReceiptsController],
  providers: [
    ReceiptsService,
    PrismaReceiptRepository,
    InProcessEvidenceAnchorAdapter,
    RpcEvidenceAnchorAdapter,
    RpcEvidenceAnchorV2Adapter,
    OffEvidenceAnchorAdapter,
    { provide: RECEIPT_REPOSITORY, useExisting: PrismaReceiptRepository },
    {
      provide: EVIDENCE_ANCHOR_PORT,
      useFactory: (
        config: ConfigService,
        inprocess: InProcessEvidenceAnchorAdapter,
        rpc: RpcEvidenceAnchorAdapter,
        rpcV2: RpcEvidenceAnchorV2Adapter,
        off: OffEvidenceAnchorAdapter,
      ) => {
        const mode = (config.get<string>('EVIDENCE_ANCHOR_MODE') ?? 'inprocess')
          .trim()
          .toLowerCase();
        if (mode === 'rpc') {
          return rpc;
        }
        if (mode === 'rpc-v2' || mode === 'rpc-v2-batch') {
          return rpcV2;
        }
        if (mode === 'off') {
          return off;
        }
        return inprocess;
      },
      inject: [
        ConfigService,
        InProcessEvidenceAnchorAdapter,
        RpcEvidenceAnchorAdapter,
        RpcEvidenceAnchorV2Adapter,
        OffEvidenceAnchorAdapter,
      ],
    },
  ],
  exports: [ReceiptsService, RECEIPT_REPOSITORY, EVIDENCE_ANCHOR_PORT],
})
export class ReceiptsModule {}
