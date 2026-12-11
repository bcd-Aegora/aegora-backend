import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { BlockchainModule } from '../../infrastructure/blockchain/blockchain.module';
import { DatabaseModule } from '../../infrastructure/database/database.module';
import { ApplyChainSyncService } from './application/apply-chain-sync.service';
import { CHAIN_SYNC_QUEUE } from './chain-sync.constants';
import { BullmqChainSyncAdapter } from './infrastructure/bullmq-chain-sync.adapter';
import { PrismaAgentStatusReader } from './infrastructure/prisma-agent-status.reader';
import { PrismaChainSyncJobStore } from './infrastructure/prisma-chain-sync-job.store';
import { PrismaPolicySnapshotReader } from './infrastructure/prisma-policy-snapshot.reader';
import { PrismaProviderSnapshotReader } from './infrastructure/prisma-provider-snapshot.reader';
import { PrismaWorkspaceApproverSnapshotReader } from './infrastructure/prisma-workspace-approver-snapshot.reader';
import { RegistryV2WorkspaceApproverAdapter } from './infrastructure/registry-v2-workspace-approver.adapter';
import { AGENT_STATUS_READER } from './ports/agent-status.reader';
import { CHAIN_SYNC_JOB_STORE } from './ports/chain-sync-job.store';
import { CHAIN_SYNC_PORT } from './ports/chain-sync.port';
import { POLICY_SNAPSHOT_READER } from './ports/policy-snapshot.reader';
import { PROVIDER_SNAPSHOT_READER } from './ports/provider-snapshot.reader';
import { WORKSPACE_APPROVER_CHAIN_PORT } from './ports/workspace-approver-chain.port';
import { WORKSPACE_APPROVER_SNAPSHOT_READER } from './ports/workspace-approver-snapshot.reader';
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
    PrismaPolicySnapshotReader,
    PrismaProviderSnapshotReader,
    PrismaWorkspaceApproverSnapshotReader,
    RegistryV2WorkspaceApproverAdapter,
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
      provide: PROVIDER_SNAPSHOT_READER,
      useExisting: PrismaProviderSnapshotReader,
    },
    {
      provide: WORKSPACE_APPROVER_SNAPSHOT_READER,
      useExisting: PrismaWorkspaceApproverSnapshotReader,
    },
    {
      provide: WORKSPACE_APPROVER_CHAIN_PORT,
      useExisting: RegistryV2WorkspaceApproverAdapter,
    },
    {
      provide: CHAIN_SYNC_PORT,
      useExisting: BullmqChainSyncAdapter,
    },
  ],
  exports: [CHAIN_SYNC_PORT, ApplyChainSyncService],
})
export class ChainSyncModule {}
