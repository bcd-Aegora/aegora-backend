import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import {
  CurrentWorkspace,
  type WorkspaceContext,
} from '../identity/workspace-context';
import { AllowApiKeys } from '../identity/allow-api-keys.decorator';
import { AgentsService } from './agents.service';
import { AgentResponseDto, toAgentResponse } from './dto/agent-response.dto';
import { CreateAgentDto } from './dto/create-agent.dto';
import { UpdateAgentDto } from './dto/update-agent.dto';

@ApiTags('agents')
@ApiBearerAuth()
@ApiSecurity('workspace-id')
@Controller('agents')
export class AgentsController {
  constructor(private readonly agentsService: AgentsService) {}

  @Post()
  @ApiOperation({ summary: 'Create an agent in the current workspace' })
  @ApiCreatedResponse({ type: AgentResponseDto })
  async create(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Body() body: CreateAgentDto,
  ): Promise<AgentResponseDto> {
    const agent = await this.agentsService.create({
      workspaceId: workspace.workspaceId,
      userSubject: workspace.userSubject,
      name: body.name,
      walletLabel: body.walletLabel,
      walletAddress: body.walletAddress,
      walletProvider: body.walletProvider,
      walletCustody: body.walletCustody,
      network: body.network,
    });
    return toAgentResponse(agent);
  }

  @Get()
  @AllowApiKeys()
  @ApiOperation({ summary: 'List agents in the current workspace' })
  @ApiOkResponse({ type: AgentResponseDto, isArray: true })
  async list(
    @CurrentWorkspace() workspace: WorkspaceContext,
  ): Promise<AgentResponseDto[]> {
    const agents = await this.agentsService.list(
      workspace.workspaceId,
      workspace.userSubject,
    );
    return agents.map(toAgentResponse);
  }

  @Get(':id')
  @AllowApiKeys()
  @ApiOperation({ summary: 'Get one agent in the current workspace' })
  @ApiOkResponse({ type: AgentResponseDto })
  async get(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Param('id') id: string,
  ): Promise<AgentResponseDto> {
    const agent = await this.agentsService.get({
      workspaceId: workspace.workspaceId,
      userSubject: workspace.userSubject,
      agentId: id,
    });
    return toAgentResponse(agent);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update agent metadata (not status)' })
  @ApiOkResponse({ type: AgentResponseDto })
  async update(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Param('id') id: string,
    @Body() body: UpdateAgentDto,
  ): Promise<AgentResponseDto> {
    const agent = await this.agentsService.update({
      workspaceId: workspace.workspaceId,
      userSubject: workspace.userSubject,
      agentId: id,
      name: body.name,
      walletLabel: body.walletLabel,
      walletAddress: body.walletAddress,
      walletProvider: body.walletProvider,
      walletCustody: body.walletCustody,
      network: body.network,
    });
    return toAgentResponse(agent);
  }

  @Post(':id/pause')
  @ApiOperation({ summary: 'Pause an agent; preflight must fail closed' })
  @ApiOkResponse({ type: AgentResponseDto })
  async pause(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Param('id') id: string,
  ): Promise<AgentResponseDto> {
    const agent = await this.agentsService.pause({
      workspaceId: workspace.workspaceId,
      userSubject: workspace.userSubject,
      agentId: id,
    });
    return toAgentResponse(agent);
  }

  @Post(':id/resume')
  @ApiOperation({ summary: 'Resume a paused agent' })
  @ApiOkResponse({ type: AgentResponseDto })
  async resume(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Param('id') id: string,
  ): Promise<AgentResponseDto> {
    const agent = await this.agentsService.resume({
      workspaceId: workspace.workspaceId,
      userSubject: workspace.userSubject,
      agentId: id,
    });
    return toAgentResponse(agent);
  }

  @Post(':id/revoke')
  @ApiOperation({ summary: 'Revoke an agent permanently' })
  @ApiOkResponse({ type: AgentResponseDto })
  async revoke(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Param('id') id: string,
  ): Promise<AgentResponseDto> {
    const agent = await this.agentsService.revoke({
      workspaceId: workspace.workspaceId,
      userSubject: workspace.userSubject,
      agentId: id,
    });
    return toAgentResponse(agent);
  }
}
