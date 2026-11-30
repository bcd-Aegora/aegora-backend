import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { BlockchainModule } from '../../infrastructure/blockchain/blockchain.module';
import { DatabaseModule } from '../../infrastructure/database/database.module';
import { ApplyChainSyncService } from './application/apply-chain-sync.service';
import { CHAIN_SYNC_QUEUE } from './chain-sync.constants';
import { BullmqChainSyncAdapter } from './infrastructure/bullmq-chain-sync.adapter';
import { PrismaAgentStatusReader } from './infrastructure/prisma-agent-status.reader';
import { PrismaChainSyncJobStore } from './infrastructure/prisma-chain-sync-job.store';
import { AGENT_STATUS_READER } from './ports/agent-status.reader';
import { CHAIN_SYNC_JOB_STORE } from './ports/chain-sync-job.store';
import { CHAIN_SYNC_PORT } from './ports/chain-sync.port';
import { ChainSyncProcessor } from './workers/chain-sync.processor';

@Module({
  imports: [
    DatabaseModule,
    BlockchainModule,
    BullModule.registerQueue({ name: CHAIN_SYNC_QUEUE }),
  ],
  providers: [
    ApplyChainSyncService,
    PrismaChainSyncJobStore,
    PrismaAgentStatusReader,
    BullmqChainSyncAdapter,
    ChainSyncProcessor,
    {
      provide: CHAIN_SYNC_JOB_STORE,
      useExisting: PrismaChainSyncJobStore,
    },
    {
      provide: AGENT_STATUS_READER,
      useExisting: PrismaAgentStatusReader,
    },
    {
      provide: CHAIN_SYNC_PORT,
      useExisting: BullmqChainSyncAdapter,
    },
  ],
  exports: [CHAIN_SYNC_PORT, ApplyChainSyncService],
})
export class ChainSyncModule {}
