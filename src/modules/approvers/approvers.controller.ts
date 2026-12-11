import { Body, Controller, Get, Put } from '@nestjs/common';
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
import { ApproversService } from './approvers.service';
import {
  ApproverSetResponseDto,
  ReplaceApproversResponseDto,
  toApproverSetResponse,
  toChainSyncStatus,
} from './dto/approver-set-response.dto';
import { ReplaceApproversDto } from './dto/replace-approvers.dto';

@ApiTags('approvers')
@ApiBearerAuth()
@ApiSecurity('workspace-id')
@Controller()
export class ApproversController {
  constructor(private readonly approversService: ApproversService) {}

  @Get('approvers')
  @ApiOperation({
    summary: 'Read the REVIEW approver set and threshold (owner only)',
  })
  @ApiOkResponse({ type: ApproverSetResponseDto })
  async getApprovers(
    @CurrentWorkspace() workspace: WorkspaceContext,
  ): Promise<ApproverSetResponseDto> {
    const set = await this.approversService.getApproverSet({
      workspaceId: workspace.workspaceId,
      userSubject: workspace.userSubject,
    });
    return toApproverSetResponse(set);
  }

  @Put('approvers')
  @ApiOperation({
    summary:
      'Replace the REVIEW approver set and threshold; the Registry is reconciled asynchronously (owner only)',
  })
  @ApiOkResponse({ type: ReplaceApproversResponseDto })
  async replaceApprovers(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Body() body: ReplaceApproversDto,
  ): Promise<ReplaceApproversResponseDto> {
    const result = await this.approversService.replaceApproverSet({
      workspaceId: workspace.workspaceId,
      userSubject: workspace.userSubject,
      approvers: body.approvers,
      threshold: body.threshold,
    });
    return {
      ...toApproverSetResponse(result.set),
      chainSync: toChainSyncStatus(result.chainSyncJob),
    };
  }
}
