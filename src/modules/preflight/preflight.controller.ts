import { Body, Controller, Get, Post, Query, Req } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import {
  CurrentWorkspace,
  type WorkspaceContext,
} from '../identity/workspace-context';
import { AllowApiKeys } from '../identity/allow-api-keys.decorator';
import { CreatePreflightDto } from './dto/create-preflight.dto';
import {
  DecisionCountsQueryDto,
  DecisionCountsResponseDto,
  toDecisionCountsResponse,
} from './dto/decision-counts.dto';
import {
  PreflightResponseDto,
  toPreflightResponse,
} from './dto/preflight-response.dto';
import { PreflightService } from './preflight.service';

@ApiTags('preflight')
@ApiBearerAuth()
@ApiSecurity('workspace-id')
@Controller('preflight')
export class PreflightController {
  constructor(private readonly preflightService: PreflightService) {}

  @Get('decision-counts')
  @ApiOperation({
    summary: 'Count preflight decisions in the workspace for one UTC day',
  })
  @ApiOkResponse({ type: DecisionCountsResponseDto })
  async decisionCounts(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Query() query: DecisionCountsQueryDto,
  ): Promise<DecisionCountsResponseDto> {
    const result = await this.preflightService.countDecisions({
      workspaceId: workspace.workspaceId,
      userSubject: workspace.userSubject,
      day: query.day,
    });
    return toDecisionCountsResponse(result);
  }

  @Post()
  @AllowApiKeys()
  @ApiOperation({
    summary: 'Evaluate a payment intent before settlement',
  })
  @ApiCreatedResponse({ type: PreflightResponseDto })
  async create(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Body() body: CreatePreflightDto,
    @Req() request: Request & { requestId?: string },
  ): Promise<PreflightResponseDto> {
    const result = await this.preflightService.run({
      workspaceId: workspace.workspaceId,
      userSubject: workspace.userSubject,
      agentId: body.agentId,
      apiKeyAgentId: workspace.apiKeyAgentId ?? null,
      idempotencyKey: body.idempotencyKey,
      amountBaseUnits: body.amountBaseUnits,
      asset: body.asset,
      network: body.network,
      providerId: body.providerId,
      category: body.category,
      orderId: body.orderId,
      correlationId: request.requestId ?? null,
    });
    return toPreflightResponse(result);
  }
}
