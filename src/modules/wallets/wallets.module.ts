import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../infrastructure/database/database.module';
import { PrismaWalletRepository } from './infrastructure/prisma-wallet.repository';
import { WALLET_REPOSITORY } from './ports/wallet.repository';
import { WalletsController } from './wallets.controller';
import { WalletsService } from './wallets.service';

@Module({
  imports: [DatabaseModule],
  controllers: [WalletsController],
  providers: [
    WalletsService,
    {
      provide: WALLET_REPOSITORY,
      useClass: PrismaWalletRepository,
    },
  ],
  exports: [WalletsService, WALLET_REPOSITORY],
})
export class WalletsModule {}
