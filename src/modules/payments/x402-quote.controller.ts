import { Controller, HttpCode, Param, Post } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import { AllowApiKeys } from '../identity/allow-api-keys.decorator';
import {
  CurrentWorkspace,
  type WorkspaceContext,
} from '../identity/workspace-context';
import { X402QuoteResponseDto } from './dto/x402.dto';
import { X402ServicesService } from './x402-services.service';

@ApiTags('payments')
@ApiBearerAuth()
@ApiSecurity('workspace-id')
@Controller('services')
export class X402QuoteController {
  constructor(private readonly services: X402ServicesService) {}

  @Post(':serviceId/quote')
  @HttpCode(200)
  @AllowApiKeys()
  @ApiOperation({
    summary: 'Ask a URL service its current price. Signs and stores nothing.',
  })
  @ApiOkResponse({ type: X402QuoteResponseDto })
  quote(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Param('serviceId') serviceId: string,
  ): Promise<X402QuoteResponseDto> {
    return this.services.quote({
      workspaceId: workspace.workspaceId,
      userSubject: workspace.userSubject,
      serviceId,
    });
  }
}
