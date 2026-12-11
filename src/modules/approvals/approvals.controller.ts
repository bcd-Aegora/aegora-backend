import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import {
  CurrentWorkspace,
  type WorkspaceContext,
} from '../identity/workspace-context';
import { AllowApiKeys } from '../identity/allow-api-keys.decorator';
import { ApprovalsService } from './approvals.service';
import {
  ApprovalResponseDto,
  toApprovalResponse,
} from './dto/approval-response.dto';
import { DecideApprovalDto } from './dto/decide-approval.dto';
import { ApprovalSigningPayloadResponseDto } from './dto/signing-payload-response.dto';
import {
  ApprovalStatuses,
  type ApprovalStatus,
} from './domain/approval-status';

@ApiTags('approvals')
@ApiBearerAuth()
@ApiSecurity('workspace-id')
@Controller('approvals')
export class ApprovalsController {
  constructor(private readonly approvalsService: ApprovalsService) {}

  @Get()
  @AllowApiKeys()
  @ApiOperation({ summary: 'List approvals in the current workspace' })
  @ApiQuery({
    name: 'status',
    required: false,
    enum: Object.values(ApprovalStatuses),
  })
  @ApiOkResponse({ type: ApprovalResponseDto, isArray: true })
  async list(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Query('status') status?: ApprovalStatus,
  ): Promise<ApprovalResponseDto[]> {
    const rows = await this.approvalsService.list(
      workspace.workspaceId,
      workspace.userSubject,
      status,
    );
    return rows.map(toApprovalResponse);
  }

  @Get(':id')
  @AllowApiKeys()
  @ApiOperation({ summary: 'Get one approval' })
  @ApiOkResponse({ type: ApprovalResponseDto })
  async get(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Param('id') id: string,
  ): Promise<ApprovalResponseDto> {
    const row = await this.approvalsService.get(
      workspace.workspaceId,
      workspace.userSubject,
      id,
    );
    return toApprovalResponse(row);
  }

  @Get(':id/signing-payload')
  @ApiOperation({
    summary:
      'Build the EIP-712 PaymentApproval signing payload for a PENDING approval',
  })
  @ApiOkResponse({ type: ApprovalSigningPayloadResponseDto })
  async getSigningPayload(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Param('id') id: string,
  ): Promise<ApprovalSigningPayloadResponseDto> {
    return this.approvalsService.getSigningPayload({
      workspaceId: workspace.workspaceId,
      userSubject: workspace.userSubject,
      approvalId: id,
    });
  }

  @Post(':id/approve')
  @ApiOperation({ summary: 'Approve a pending REVIEW request' })
  @ApiOkResponse({ type: ApprovalResponseDto })
  async approve(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Param('id') id: string,
    @Body() body: DecideApprovalDto,
  ): Promise<ApprovalResponseDto> {
    const row = await this.approvalsService.approve({
      workspaceId: workspace.workspaceId,
      userSubject: workspace.userSubject,
      approvalId: id,
      note: body.note,
      signature: body.signature,
    });
    return toApprovalResponse(row);
  }

  @Post(':id/reject')
  @ApiOperation({ summary: 'Reject a pending REVIEW request' })
  @ApiOkResponse({ type: ApprovalResponseDto })
  async reject(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Param('id') id: string,
    @Body() body: DecideApprovalDto,
  ): Promise<ApprovalResponseDto> {
    const row = await this.approvalsService.reject({
      workspaceId: workspace.workspaceId,
      userSubject: workspace.userSubject,
      approvalId: id,
      note: body.note,
    });
    return toApprovalResponse(row);
  }
}
