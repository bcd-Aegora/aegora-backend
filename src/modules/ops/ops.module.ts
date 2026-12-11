import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../infrastructure/database/database.module';
import { HealthModule } from '../health/health.module';
import { WorkspaceAccessModule } from '../identity/workspace-access.module';
import { OpsStatusService } from './application/ops-status.service';
import { PrismaOpsActivityReader } from './infrastructure/prisma-ops-activity.reader';
import { RpcOpsChainProbe } from './infrastructure/rpc-ops-chain-probe';
import { OpsController } from './ops.controller';
import { OPS_ACTIVITY_READER } from './ports/ops-activity.reader';
import { OPS_CHAIN_PROBE } from './ports/ops-chain-probe.port';

/** Operator status: read-only aggregates over health, chain and workspace activity. */
@Module({
  imports: [DatabaseModule, HealthModule, WorkspaceAccessModule],
  controllers: [OpsController],
  providers: [
    OpsStatusService,
    { provide: OPS_CHAIN_PROBE, useClass: RpcOpsChainProbe },
    { provide: OPS_ACTIVITY_READER, useClass: PrismaOpsActivityReader },
  ],
})
export class OpsModule {}
