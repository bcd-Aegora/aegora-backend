import { Body, Controller, Post, Req } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOperation,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import {
  CurrentWorkspace,
  type WorkspaceContext,
} from '../identity/workspace-context';
import { CreatePreflightDto } from './dto/create-preflight.dto';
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

  @Post()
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
