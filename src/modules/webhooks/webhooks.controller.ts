import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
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
import {
  CurrentWorkspace,
  type WorkspaceContext,
} from '../identity/workspace-context';
import {
  CreatedWebhookDto,
  CreateWebhookDto,
  WebhookDeliveryDto,
  WebhookSummaryDto,
} from './dto/webhook.dto';
import {
  WebhooksService,
  type DeliverySummary,
  type WebhookSummary,
} from './webhooks.service';

function toDto(row: WebhookSummary): WebhookSummaryDto {
  return {
    id: row.id,
    url: row.url,
    events: row.events,
    secretPrefix: row.secretPrefix,
    active: row.active,
    createdAt: row.createdAt.toISOString(),
  };
}

function toDeliveryDto(row: DeliverySummary): WebhookDeliveryDto {
  return {
    ...row,
    nextAttemptAt:
      row.status === 'PENDING' ? row.nextAttemptAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    deliveredAt: row.deliveredAt?.toISOString() ?? null,
  };
}

@ApiTags('webhooks')
@ApiBearerAuth()
@ApiSecurity('workspace-id')
@Controller('webhooks')
export class WebhooksController {
  constructor(private readonly webhooks: WebhooksService) {}

  @Post()
  @ApiOperation({
    summary:
      'Register an outbound webhook endpoint (signing secret returned once)',
  })
  @ApiCreatedResponse({ type: CreatedWebhookDto })
  async create(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Body() body: CreateWebhookDto,
  ): Promise<CreatedWebhookDto> {
    const created = await this.webhooks.create({
      workspaceId: workspace.workspaceId,
      actorSubject: workspace.userSubject,
      url: body.url,
      events: body.events,
    });
    return {
      id: created.id,
      url: created.url,
      events: created.events,
      secretPrefix: created.secretPrefix,
      active: created.active,
      createdAt: created.createdAt.toISOString(),
      signingSecret: created.signingSecret,
    };
  }

  @Get()
  @ApiOperation({ summary: 'List registered webhooks in the workspace' })
  @ApiOkResponse({ type: WebhookSummaryDto, isArray: true })
  async list(
    @CurrentWorkspace() workspace: WorkspaceContext,
  ): Promise<WebhookSummaryDto[]> {
    const rows = await this.webhooks.list(
      workspace.workspaceId,
      workspace.userSubject,
    );
    return rows.map(toDto);
  }

  @Get(':id/deliveries')
  @ApiOperation({ summary: 'Latest 20 deliveries for a webhook' })
  @ApiOkResponse({ type: WebhookDeliveryDto, isArray: true })
  async deliveries(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Param('id') id: string,
  ): Promise<WebhookDeliveryDto[]> {
    const rows = await this.webhooks.listDeliveries(
      workspace.workspaceId,
      workspace.userSubject,
      id,
    );
    return rows.map(toDeliveryDto);
  }

  @Post(':id/deliveries/:deliveryId/retry')
  @ApiOperation({ summary: 'Send a failed delivery again' })
  @ApiOkResponse({ type: WebhookDeliveryDto })
  async retry(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Param('id') id: string,
    @Param('deliveryId') deliveryId: string,
  ): Promise<WebhookDeliveryDto> {
    return toDeliveryDto(
      await this.webhooks.redeliver(
        workspace.workspaceId,
        workspace.userSubject,
        id,
        deliveryId,
      ),
    );
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete a webhook subscription' })
  @ApiNoContentResponse()
  async remove(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Param('id') id: string,
  ): Promise<void> {
    await this.webhooks.remove(
      workspace.workspaceId,
      workspace.userSubject,
      id,
    );
  }

  @Post(':id/test')
  @ApiOperation({ summary: 'Send a signed test event to a webhook endpoint' })
  async test(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Param('id') id: string,
  ): Promise<{ ok: boolean; statusCode: number | null; deliveredAt: string }> {
    return this.webhooks.testDelivery(
      workspace.workspaceId,
      workspace.userSubject,
      id,
    );
  }
}
