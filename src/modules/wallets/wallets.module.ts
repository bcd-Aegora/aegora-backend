import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../infrastructure/database/database.module';
import { ChainSyncModule } from '../chain-sync/chain-sync.module';
import { PrismaApproverStatusReader } from './infrastructure/prisma-approver-status.reader';
import { PrismaWalletRepository } from './infrastructure/prisma-wallet.repository';
import {
  APPROVER_STATUS_READER,
  WALLET_REPOSITORY,
} from './ports/wallet.repository';
import { WalletsController } from './wallets.controller';
import { WalletsService } from './wallets.service';

@Module({
  imports: [DatabaseModule, ChainSyncModule],
  controllers: [WalletsController],
  providers: [
    WalletsService,
    {
      provide: WALLET_REPOSITORY,
      useClass: PrismaWalletRepository,
    },
    {
      provide: APPROVER_STATUS_READER,
      useClass: PrismaApproverStatusReader,
    },
  ],
  exports: [WalletsService, WALLET_REPOSITORY, APPROVER_STATUS_READER],
})
export class WalletsModule {}
