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
import { CreateProviderDto } from './dto/create-provider.dto';
import { CreatePaidServiceDto } from './dto/create-service.dto';
import {
  PaidServiceResponseDto,
  ProviderResponseDto,
  toPaidServiceResponse,
  toProviderResponse,
} from './dto/provider-response.dto';
import {
  ServiceHistoryResponseDto,
  toServiceHistoryResponse,
} from './dto/service-history-response.dto';
import { UpdatePaidServiceDto } from './dto/update-service.dto';
import { ProvidersService } from './providers.service';

@ApiTags('providers')
@ApiBearerAuth()
@ApiSecurity('workspace-id')
@Controller()
export class ProvidersController {
  constructor(private readonly providersService: ProvidersService) {}

  @Post('providers')
  @ApiOperation({ summary: 'Register a provider in the workspace' })
  @ApiCreatedResponse({ type: ProviderResponseDto })
  async createProvider(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Body() body: CreateProviderDto,
  ): Promise<ProviderResponseDto> {
    const row = await this.providersService.createProvider({
      workspaceId: workspace.workspaceId,
      userSubject: workspace.userSubject,
      name: body.name,
      verified: body.verified,
    });
    return toProviderResponse(row);
  }

  @Get('providers')
  @ApiOperation({ summary: 'List providers in the workspace' })
  @ApiOkResponse({ type: ProviderResponseDto, isArray: true })
  async listProviders(
    @CurrentWorkspace() workspace: WorkspaceContext,
  ): Promise<ProviderResponseDto[]> {
    const rows = await this.providersService.listProviders(
      workspace.workspaceId,
      workspace.userSubject,
    );
    return rows.map(toProviderResponse);
  }

  @Post('providers/:providerId/services')
  @ApiOperation({ summary: 'Register a paid service with payTo address' })
  @ApiCreatedResponse({ type: PaidServiceResponseDto })
  async createService(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Param('providerId') providerId: string,
    @Body() body: CreatePaidServiceDto,
  ): Promise<PaidServiceResponseDto> {
    const row = await this.providersService.createService({
      workspaceId: workspace.workspaceId,
      userSubject: workspace.userSubject,
      providerId,
      externalKey: body.externalKey,
      name: body.name,
      payTo: body.payTo,
      network: body.network,
      category: body.category,
      endpointUrl: body.endpointUrl,
      maxPriceBaseUnits: body.maxPriceBaseUnits,
    });
    return toPaidServiceResponse(row);
  }

  @Get('services')
  @ApiOperation({ summary: 'List paid services in the workspace' })
  @ApiOkResponse({ type: PaidServiceResponseDto, isArray: true })
  async listServices(
    @CurrentWorkspace() workspace: WorkspaceContext,
  ): Promise<PaidServiceResponseDto[]> {
    const rows = await this.providersService.listServices(
      workspace.workspaceId,
      workspace.userSubject,
    );
    return rows.map(({ service, metrics }) =>
      toPaidServiceResponse(service, metrics),
    );
  }

  @Post('services/:serviceId/pause')
  @ApiOperation({ summary: 'Pause a paid service (agents should not pay it)' })
  @ApiOkResponse({ type: PaidServiceResponseDto })
  async pauseService(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Param('serviceId') serviceId: string,
  ): Promise<PaidServiceResponseDto> {
    const row = await this.providersService.pauseService({
      workspaceId: workspace.workspaceId,
      userSubject: workspace.userSubject,
      serviceId,
    });
    return toPaidServiceResponse(row);
  }

  @Post('services/:serviceId/resume')
  @ApiOperation({ summary: 'Resume a paused paid service' })
  @ApiOkResponse({ type: PaidServiceResponseDto })
  async resumeService(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Param('serviceId') serviceId: string,
  ): Promise<PaidServiceResponseDto> {
    const row = await this.providersService.resumeService({
      workspaceId: workspace.workspaceId,
      userSubject: workspace.userSubject,
      serviceId,
    });
    return toPaidServiceResponse(row);
  }

  @Patch('services/:serviceId')
  @ApiOperation({
    summary:
      'Edit a service name or category (payTo, network and externalKey cannot change)',
  })
  @ApiOkResponse({ type: PaidServiceResponseDto })
  async updateService(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Param('serviceId') serviceId: string,
    @Body() body: UpdatePaidServiceDto,
  ): Promise<PaidServiceResponseDto> {
    const row = await this.providersService.updateService({
      workspaceId: workspace.workspaceId,
      userSubject: workspace.userSubject,
      serviceId,
      name: body.name,
      category: body.category,
    });
    return toPaidServiceResponse(row);
  }

  @Get('services/:serviceId/history')
  @ApiOperation({
    summary:
      'History of a service: who registered, edited, paused or resumed it (newest first, max 100)',
  })
  @ApiOkResponse({ type: ServiceHistoryResponseDto })
  async getServiceHistory(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Param('serviceId') serviceId: string,
  ): Promise<ServiceHistoryResponseDto> {
    const events = await this.providersService.getServiceHistory({
      workspaceId: workspace.workspaceId,
      userSubject: workspace.userSubject,
      serviceId,
    });
    return toServiceHistoryResponse(events);
  }
}
