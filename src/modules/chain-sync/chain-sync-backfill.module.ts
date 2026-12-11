import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { validateEnv } from '../../app/config/validate-env';
import { DatabaseModule } from '../../infrastructure/database/database.module';
import { QueueModule } from '../../infrastructure/queue/queue.module';
import { ChainSyncBackfill } from './application/chain-sync-backfill';
import { CHAIN_SYNC_QUEUE } from './chain-sync.constants';
import { BullmqChainSyncAdapter } from './infrastructure/bullmq-chain-sync.adapter';
import { BullmqChainSyncDispatcher } from './infrastructure/bullmq-chain-sync.dispatcher';
import { PrismaBackfillSource } from './infrastructure/prisma-backfill-source';
import { PrismaChainSyncJobStore } from './infrastructure/prisma-chain-sync-job.store';
import { BACKFILL_SOURCE } from './ports/backfill-source.port';
import { CHAIN_SYNC_DISPATCHER } from './ports/chain-sync-dispatcher.port';
import { CHAIN_SYNC_JOB_STORE } from './ports/chain-sync-job.store';
import { CHAIN_SYNC_PORT } from './ports/chain-sync.port';

/**
 * For `npm run chain:v2-backfill` only. It enqueues jobs and registers no
 * worker: the running API applies them, with its registrar key.
 */
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    QueueModule,
    DatabaseModule,
    BullModule.registerQueue({ name: CHAIN_SYNC_QUEUE }),
  ],
  providers: [
    ChainSyncBackfill,
    PrismaChainSyncJobStore,
    PrismaBackfillSource,
    BullmqChainSyncDispatcher,
    BullmqChainSyncAdapter,
    { provide: CHAIN_SYNC_JOB_STORE, useExisting: PrismaChainSyncJobStore },
    { provide: BACKFILL_SOURCE, useExisting: PrismaBackfillSource },
    { provide: CHAIN_SYNC_DISPATCHER, useExisting: BullmqChainSyncDispatcher },
    { provide: CHAIN_SYNC_PORT, useExisting: BullmqChainSyncAdapter },
  ],
})
export class ChainSyncBackfillModule {}
