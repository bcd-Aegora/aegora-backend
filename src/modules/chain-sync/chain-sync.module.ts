import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { BlockchainModule } from '../../infrastructure/blockchain/blockchain.module';
import { DatabaseModule } from '../../infrastructure/database/database.module';
import { WorkspaceAccessModule } from '../identity/workspace-access.module';
import { ApplyChainSyncService } from './application/apply-chain-sync.service';
import { ChainSyncRecoveryService } from './application/chain-sync-recovery.service';
import { ChainSyncSweeper } from './application/chain-sync-sweeper';
import { VaultRefill } from './application/vault-refill';
import { ChainSyncController } from './chain-sync.controller';
import { RegistryReadinessQuery } from './application/registry-readiness.query';
import { RegistryV2SyncApplier } from './application/registry-v2-sync.applier';
import { CHAIN_SYNC_QUEUE } from './chain-sync.constants';
import { BullmqChainSyncAdapter } from './infrastructure/bullmq-chain-sync.adapter';
import { BullmqChainSyncDispatcher } from './infrastructure/bullmq-chain-sync.dispatcher';
import { ChainSyncSweepScheduler } from './infrastructure/chain-sync-sweep.scheduler';
import { ConfigOnChainAssetCatalog } from './infrastructure/config-onchain-asset-catalog';
import { PrismaAgentStatusReader } from './infrastructure/prisma-agent-status.reader';
import { PrismaApproverSnapshotReader } from './infrastructure/prisma-approver-snapshot.reader';
import { PrismaChainSyncJobStore } from './infrastructure/prisma-chain-sync-job.store';
import { PrismaPolicySnapshotReader } from './infrastructure/prisma-policy-snapshot.reader';
import { PrismaProviderSnapshotReader } from './infrastructure/prisma-provider-snapshot.reader';
import { RpcRegistryV2Writer } from './infrastructure/rpc-registry-v2.writer';
import { RpcVaultFunder } from './infrastructure/rpc-vault-funder';
import { AGENT_STATUS_READER } from './ports/agent-status.reader';
import { APPROVER_SNAPSHOT_READER } from './ports/approver-snapshot.reader';
import { CHAIN_SYNC_DISPATCHER } from './ports/chain-sync-dispatcher.port';
import { CHAIN_SYNC_JOB_STORE } from './ports/chain-sync-job.store';
import { CHAIN_SYNC_PORT } from './ports/chain-sync.port';
import { ONCHAIN_ASSET_CATALOG } from './ports/onchain-asset-catalog.port';
import { POLICY_SNAPSHOT_READER } from './ports/policy-snapshot.reader';
import { PROVIDER_SNAPSHOT_READER } from './ports/provider-snapshot.reader';
import { REGISTRY_V2_WRITER } from './ports/registry-v2-writer.port';
import { VAULT_FUNDER } from './ports/vault-funder.port';
import { ChainSyncProcessor } from './workers/chain-sync.processor';

@Module({
  imports: [
    DatabaseModule,
    BlockchainModule,
    WorkspaceAccessModule,
    BullModule.registerQueue({ name: CHAIN_SYNC_QUEUE }),
  ],
  controllers: [ChainSyncController],
  providers: [
    ApplyChainSyncService,
    ChainSyncRecoveryService,
    ChainSyncSweeper,
    VaultRefill,
    ChainSyncSweepScheduler,
    BullmqChainSyncDispatcher,
    {
      provide: CHAIN_SYNC_DISPATCHER,
      useExisting: BullmqChainSyncDispatcher,
    },
    RegistryV2SyncApplier,
    RegistryReadinessQuery,
    RpcRegistryV2Writer,
    RpcVaultFunder,
    { provide: VAULT_FUNDER, useExisting: RpcVaultFunder },
    ConfigOnChainAssetCatalog,
    PrismaChainSyncJobStore,
    PrismaAgentStatusReader,
    PrismaApproverSnapshotReader,
    PrismaPolicySnapshotReader,
    PrismaProviderSnapshotReader,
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
      provide: APPROVER_SNAPSHOT_READER,
      useExisting: PrismaApproverSnapshotReader,
    },
    {
      provide: POLICY_SNAPSHOT_READER,
      useExisting: PrismaPolicySnapshotReader,
    },
    {
      provide: PROVIDER_SNAPSHOT_READER,
      useExisting: PrismaProviderSnapshotReader,
    },
    {
      provide: REGISTRY_V2_WRITER,
      useExisting: RpcRegistryV2Writer,
    },
    {
      provide: ONCHAIN_ASSET_CATALOG,
      useExisting: ConfigOnChainAssetCatalog,
    },
    {
      provide: CHAIN_SYNC_PORT,
      useExisting: BullmqChainSyncAdapter,
    },
  ],
  exports: [
    CHAIN_SYNC_PORT,
    ApplyChainSyncService,
    RegistryReadinessQuery,
    VaultRefill,
  ],
})
export class ChainSyncModule {}
