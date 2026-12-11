import { Controller, Get, Param, Post } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import {
  CurrentWorkspace,
  type WorkspaceContext,
} from '../identity/workspace-context';
import { ChainSyncRecoveryService } from './application/chain-sync-recovery.service';
import {
  ChainSyncJobResponseDto,
  toChainSyncJobResponse,
} from './dto/chain-sync-job-response.dto';

@ApiTags('chain-sync')
@ApiBearerAuth()
@ApiSecurity('workspace-id')
@Controller('chain-sync')
export class ChainSyncController {
  constructor(private readonly recovery: ChainSyncRecoveryService) {}

  @Get('jobs')
  @ApiOperation({
    summary:
      'On-chain Registry sync jobs that need attention: every FAILED job, and PENDING or PROCESSING jobs stuck for over 5 minutes. Newest first, at most 200. Requires chain-sync:manage (OWNER, ADMIN).',
  })
  @ApiOkResponse({ type: ChainSyncJobResponseDto, isArray: true })
  async list(
    @CurrentWorkspace() workspace: WorkspaceContext,
  ): Promise<ChainSyncJobResponseDto[]> {
    const jobs = await this.recovery.listNeedingAttention(
      workspace.workspaceId,
      workspace.userSubject,
    );
    return jobs.map(toChainSyncJobResponse);
  }

  @Post('jobs/:id/retry')
  @ApiOperation({
    summary:
      'Retry a FAILED (or stuck) Registry sync job after fixing its cause. The job re-reads current state, so retrying is safe. 404 CHAIN_SYNC_JOB_NOT_FOUND, 409 CHAIN_SYNC_JOB_NOT_RETRYABLE. Requires chain-sync:manage (OWNER, ADMIN).',
  })
  @ApiOkResponse({ type: ChainSyncJobResponseDto })
  async retry(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Param('id') id: string,
  ): Promise<ChainSyncJobResponseDto> {
    return toChainSyncJobResponse(
      await this.recovery.retry(
        workspace.workspaceId,
        workspace.userSubject,
        id,
      ),
    );
  }
}
