import { Body, Controller, Get, Param, Post } from '@nestjs/common';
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
import {
  IncidentResponseDto,
  toIncidentResponse,
} from './dto/incident-response.dto';
import { OpenIncidentDto } from './dto/open-incident.dto';
import { RiskService } from './risk.service';

@ApiTags('risk')
@ApiBearerAuth()
@ApiSecurity('workspace-id')
@Controller('risk')
export class RiskController {
  constructor(private readonly riskService: RiskService) {}

  @Get('incidents')
  @ApiOperation({ summary: 'List active risk incidents in the workspace' })
  @ApiOkResponse({ type: IncidentResponseDto, isArray: true })
  async list(
    @CurrentWorkspace() workspace: WorkspaceContext,
  ): Promise<IncidentResponseDto[]> {
    const rows = await this.riskService.listActive(
      workspace.workspaceId,
      workspace.userSubject,
    );
    return rows.map(toIncidentResponse);
  }

  @Post('incidents')
  @ApiOperation({
    summary:
      'Open an incident that fail-closes preflight (agent-scoped or workspace-wide)',
  })
  @ApiCreatedResponse({ type: IncidentResponseDto })
  async open(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Body() body: OpenIncidentDto,
  ): Promise<IncidentResponseDto> {
    const row = await this.riskService.openIncident({
      workspaceId: workspace.workspaceId,
      userSubject: workspace.userSubject,
      summary: body.summary,
      agentId: body.agentId,
    });
    return toIncidentResponse(row);
  }

  @Post('incidents/:id/clear')
  @ApiOperation({ summary: 'Clear an active incident' })
  @ApiOkResponse({ type: IncidentResponseDto })
  async clear(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Param('id') id: string,
  ): Promise<IncidentResponseDto> {
    const row = await this.riskService.clearIncident({
      workspaceId: workspace.workspaceId,
      userSubject: workspace.userSubject,
      incidentId: id,
    });
    return toIncidentResponse(row);
  }
}
