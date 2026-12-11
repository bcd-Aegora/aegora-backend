import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';
import { CurrentUser, type CurrentUserClaims } from '../identity/current-user';
import {
  CurrentWorkspace,
  type WorkspaceContext,
} from '../identity/workspace-context';
import { AddMemberDto } from './dto/add-member.dto';
import { CreateWorkspaceDto } from './dto/create-workspace.dto';
import {
  MembershipResponseDto,
  toMembershipResponseDto,
  toWorkspaceQuotaDto,
  toWorkspaceSummaryDto,
  WorkspaceQuotaDto,
  WorkspaceSummaryDto,
} from './dto/membership-response.dto';
import { UpdateMemberDto } from './dto/update-member.dto';
import { MembershipsService } from './memberships.service';

@ApiTags('workspaces')
@ApiBearerAuth()
@Controller()
export class MembershipsController {
  constructor(private readonly memberships: MembershipsService) {}

  @Post('workspaces')
  @ApiOperation({
    summary:
      'Create a workspace; caller becomes OWNER. 409 WORKSPACE_LIMIT_REACHED at the per-owner limit',
  })
  @ApiCreatedResponse({ type: WorkspaceSummaryDto })
  async createWorkspace(
    @CurrentUser() user: CurrentUserClaims,
    @Body() body: CreateWorkspaceDto,
  ): Promise<WorkspaceSummaryDto> {
    const row = await this.memberships.createWorkspace({
      userSubject: user.subject,
      email: user.email,
      name: body.name,
    });
    return toWorkspaceSummaryDto(row);
  }

  @Get('workspaces/quota')
  @ApiOperation({
    summary: 'Workspaces the caller owns and the most they may own',
  })
  @ApiOkResponse({ type: WorkspaceQuotaDto })
  async workspaceQuota(
    @CurrentUser() user: CurrentUserClaims,
  ): Promise<WorkspaceQuotaDto> {
    return toWorkspaceQuotaDto(
      await this.memberships.workspaceQuota({ userSubject: user.subject }),
    );
  }

  @Get('workspaces')
  @ApiOperation({ summary: 'List workspaces for the authenticated subject' })
  @ApiOkResponse({ type: WorkspaceSummaryDto, isArray: true })
  async listMyWorkspaces(
    @CurrentUser() user: CurrentUserClaims,
  ): Promise<WorkspaceSummaryDto[]> {
    const rows = await this.memberships.listMyWorkspaces({
      userSubject: user.subject,
      email: user.email,
    });
    return rows.map(toWorkspaceSummaryDto);
  }

  @Patch('workspaces/:workspaceId')
  @ApiSecurity('workspace-id')
  @ApiOperation({ summary: 'Rename a workspace (OWNER only)' })
  @ApiOkResponse({ type: WorkspaceSummaryDto })
  async renameWorkspace(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Param('workspaceId') workspaceId: string,
    @Body() body: CreateWorkspaceDto,
  ): Promise<WorkspaceSummaryDto> {
    assertWorkspaceParam(workspace.workspaceId, workspaceId);
    const row = await this.memberships.renameWorkspace({
      workspaceId: workspace.workspaceId,
      actorSubject: workspace.userSubject,
      name: body.name,
    });
    return toWorkspaceSummaryDto(row);
  }

  @Delete('workspaces/:workspaceId')
  @HttpCode(204)
  @ApiSecurity('workspace-id')
  @ApiOperation({ summary: 'Delete an empty workspace (OWNER only)' })
  @ApiNoContentResponse()
  async deleteWorkspace(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Param('workspaceId') workspaceId: string,
  ): Promise<void> {
    assertWorkspaceParam(workspace.workspaceId, workspaceId);
    await this.memberships.deleteWorkspace({
      workspaceId: workspace.workspaceId,
      actorSubject: workspace.userSubject,
    });
  }

  @Get('workspaces/:workspaceId/members')
  @ApiSecurity('workspace-id')
  @ApiOperation({ summary: 'List members of a workspace' })
  @ApiOkResponse({ type: MembershipResponseDto, isArray: true })
  async listMembers(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Param('workspaceId') workspaceId: string,
  ): Promise<MembershipResponseDto[]> {
    assertWorkspaceParam(workspace.workspaceId, workspaceId);
    const rows = await this.memberships.listMembers(
      workspace.workspaceId,
      workspace.userSubject,
    );
    return rows.map(toMembershipResponseDto);
  }

  @Post('workspaces/:workspaceId/members')
  @ApiSecurity('workspace-id')
  @ApiOperation({ summary: 'Invite a member by email' })
  @ApiCreatedResponse({ type: MembershipResponseDto })
  async addMember(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Param('workspaceId') workspaceId: string,
    @Body() body: AddMemberDto,
  ): Promise<MembershipResponseDto> {
    assertWorkspaceParam(workspace.workspaceId, workspaceId);
    const row = await this.memberships.addMember({
      workspaceId: workspace.workspaceId,
      actorSubject: workspace.userSubject,
      email: body.email,
      role: body.role,
    });
    return toMembershipResponseDto(row);
  }

  @Patch('workspaces/:workspaceId/members/:membershipId')
  @ApiSecurity('workspace-id')
  @ApiOperation({ summary: 'Change a member role' })
  @ApiOkResponse({ type: MembershipResponseDto })
  async updateMember(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Param('workspaceId') workspaceId: string,
    @Param('membershipId') membershipId: string,
    @Body() body: UpdateMemberDto,
  ): Promise<MembershipResponseDto> {
    assertWorkspaceParam(workspace.workspaceId, workspaceId);
    const row = await this.memberships.updateMemberRole({
      workspaceId: workspace.workspaceId,
      actorSubject: workspace.userSubject,
      membershipId,
      role: body.role,
    });
    return toMembershipResponseDto(row);
  }

  @Delete('workspaces/:workspaceId/members/:membershipId')
  @HttpCode(204)
  @ApiSecurity('workspace-id')
  @ApiOperation({ summary: 'Remove a member' })
  @ApiNoContentResponse()
  async removeMember(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Param('workspaceId') workspaceId: string,
    @Param('membershipId') membershipId: string,
  ): Promise<void> {
    assertWorkspaceParam(workspace.workspaceId, workspaceId);
    await this.memberships.removeMember({
      workspaceId: workspace.workspaceId,
      actorSubject: workspace.userSubject,
      membershipId,
    });
  }

  @Post('workspaces/:workspaceId/members/:membershipId/resend-invite')
  @ApiSecurity('workspace-id')
  @ApiOperation({ summary: 'Resend an invite email for a pending membership' })
  @ApiOkResponse({ type: MembershipResponseDto })
  async resendInvite(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Param('workspaceId') workspaceId: string,
    @Param('membershipId') membershipId: string,
  ): Promise<MembershipResponseDto> {
    assertWorkspaceParam(workspace.workspaceId, workspaceId);
    const row = await this.memberships.resendInvite({
      workspaceId: workspace.workspaceId,
      actorSubject: workspace.userSubject,
      membershipId,
    });
    return toMembershipResponseDto(row);
  }
}

function assertWorkspaceParam(headerId: string, pathId: string): void {
  if (headerId !== pathId) {
    throw new AppError(
      ErrorCodes.MEMBERSHIP_INVALID,
      'X-Workspace-Id must match the workspace path',
      400,
    );
  }
}
