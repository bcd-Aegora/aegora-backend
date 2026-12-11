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
  WebhookSummaryDto,
} from './dto/webhook.dto';
import { WebhooksService, type WebhookSummary } from './webhooks.service';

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
