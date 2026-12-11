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
import { ApiKeysService, type ApiKeySummary } from './api-keys.service';
import {
  ApiKeySummaryDto,
  CreateApiKeyDto,
  CreatedApiKeyDto,
} from './dto/create-api-key.dto';

function toDto(row: ApiKeySummary): ApiKeySummaryDto {
  return {
    id: row.id,
    name: row.name,
    agentId: row.agentId,
    scopes: row.scopes,
    keyPrefix: row.keyPrefix,
    createdAt: row.createdAt.toISOString(),
    lastUsedAt: row.lastUsedAt ? row.lastUsedAt.toISOString() : null,
    revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
  };
}

@ApiTags('api-keys')
@ApiBearerAuth()
@ApiSecurity('workspace-id')
@Controller('api-keys')
export class ApiKeysController {
  constructor(private readonly apiKeys: ApiKeysService) {}

  @Post()
  @ApiOperation({
    summary:
      'Create an API key with explicit scopes (secret returned once). Callers must hold every scope.',
  })
  @ApiCreatedResponse({ type: CreatedApiKeyDto })
  async create(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Body() body: CreateApiKeyDto,
  ): Promise<CreatedApiKeyDto> {
    const created = await this.apiKeys.create({
      workspaceId: workspace.workspaceId,
      actorSubject: workspace.userSubject,
      name: body.name,
      agentId: body.agentId ?? null,
      scopes: body.scopes,
    });
    return {
      ...toDto(created),
      secretKey: created.secretKey,
    };
  }

  @Get()
  @ApiOperation({ summary: 'List API keys in the workspace' })
  @ApiOkResponse({ type: ApiKeySummaryDto, isArray: true })
  async list(
    @CurrentWorkspace() workspace: WorkspaceContext,
  ): Promise<ApiKeySummaryDto[]> {
    const rows = await this.apiKeys.list(
      workspace.workspaceId,
      workspace.userSubject,
    );
    return rows.map(toDto);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Revoke an API key' })
  @ApiNoContentResponse()
  async revoke(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Param('id') id: string,
  ): Promise<void> {
    await this.apiKeys.revoke(workspace.workspaceId, workspace.userSubject, id);
  }
}
