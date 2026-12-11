import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { BlockchainModule } from '../../infrastructure/blockchain/blockchain.module';
import { DatabaseModule } from '../../infrastructure/database/database.module';
import { ApplyChainSyncService } from './application/apply-chain-sync.service';
import { PolicyReconciliationService } from './application/policy-reconciliation.service';
import { CHAIN_SYNC_QUEUE } from './chain-sync.constants';
import { BullmqChainSyncAdapter } from './infrastructure/bullmq-chain-sync.adapter';
import { PrismaAgentStatusReader } from './infrastructure/prisma-agent-status.reader';
import { PrismaChainSyncJobStore } from './infrastructure/prisma-chain-sync-job.store';
import { PrismaPolicySnapshotReader } from './infrastructure/prisma-policy-snapshot.reader';
import { PrismaPolicyReconciliationStore } from './infrastructure/prisma-policy-reconciliation.store';
import { PrismaProviderSnapshotReader } from './infrastructure/prisma-provider-snapshot.reader';
import { PrismaRegistryWriteLock } from './infrastructure/prisma-registry-write-lock';
import { AGENT_STATUS_READER } from './ports/agent-status.reader';
import { CHAIN_SYNC_JOB_STORE } from './ports/chain-sync-job.store';
import { CHAIN_SYNC_PORT } from './ports/chain-sync.port';
import { POLICY_SNAPSHOT_READER } from './ports/policy-snapshot.reader';
import { POLICY_RECONCILIATION_STORE } from './ports/policy-reconciliation.store';
import { PROVIDER_SNAPSHOT_READER } from './ports/provider-snapshot.reader';
import { REGISTRY_WRITE_LOCK } from './ports/registry-write-lock';
import { ChainSyncProcessor } from './workers/chain-sync.processor';

@Module({
  imports: [
    DatabaseModule,
    BlockchainModule,
    BullModule.registerQueue({ name: CHAIN_SYNC_QUEUE }),
  ],
  providers: [
    ApplyChainSyncService,
    PolicyReconciliationService,
    PrismaChainSyncJobStore,
    PrismaAgentStatusReader,
    PrismaPolicySnapshotReader,
    PrismaPolicyReconciliationStore,
    PrismaProviderSnapshotReader,
    PrismaRegistryWriteLock,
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
      provide: POLICY_SNAPSHOT_READER,
      useExisting: PrismaPolicySnapshotReader,
    },
    {
      provide: POLICY_RECONCILIATION_STORE,
      useExisting: PrismaPolicyReconciliationStore,
    },
    {
      provide: REGISTRY_WRITE_LOCK,
      useExisting: PrismaRegistryWriteLock,
    },
    {
      provide: PROVIDER_SNAPSHOT_READER,
      useExisting: PrismaProviderSnapshotReader,
    },
    {
      provide: CHAIN_SYNC_PORT,
      useExisting: BullmqChainSyncAdapter,
    },
  ],
  exports: [
    CHAIN_SYNC_PORT,
    ApplyChainSyncService,
    PolicyReconciliationService,
  ],
})
export class ChainSyncModule {}
