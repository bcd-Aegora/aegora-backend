import { Controller, Get } from '@nestjs/common';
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
import { OpsStatusService } from './application/ops-status.service';
import {
  OpsStatusResponseDto,
  toOpsStatusResponse,
} from './dto/ops-status-response.dto';

@ApiTags('ops')
@ApiBearerAuth()
@ApiSecurity('workspace-id')
@Controller('ops')
export class OpsController {
  constructor(private readonly ops: OpsStatusService) {}

  @Get('status')
  @ApiOperation({
    summary:
      'Operational status for this workspace: dependencies, chain head, backend wallet balances (public addresses only), chain-sync jobs and 24h payment outcomes, with the issues to act on first. Chain reads are cached for 15s. Requires chain-sync:manage (OWNER, ADMIN).',
  })
  @ApiOkResponse({ type: OpsStatusResponseDto })
  async status(
    @CurrentWorkspace() workspace: WorkspaceContext,
  ): Promise<OpsStatusResponseDto> {
    return toOpsStatusResponse(
      await this.ops.status({
        workspaceId: workspace.workspaceId,
        userSubject: workspace.userSubject,
      }),
    );
  }
}
