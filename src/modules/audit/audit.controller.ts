import { Controller, Get, Param } from '@nestjs/common';
import {
  ApiBearerAuth,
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
import {
  AuditTimelineResponseDto,
  toAuditTimelineResponse,
} from './dto/audit-timeline-response.dto';
import { AuditService } from './audit.service';

@ApiTags('audit')
@ApiBearerAuth()
@ApiSecurity('workspace-id')
@Controller('audit')
export class AuditController {
  constructor(private readonly auditService: AuditService) {}

  @Get('timeline/:paymentRequestId')
  @AllowApiKeys()
  @ApiOperation({
    summary:
      'Reconstruct request → preflight → approval → payment → receipt for a payment request',
  })
  @ApiOkResponse({ type: AuditTimelineResponseDto })
  async getTimeline(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Param('paymentRequestId') paymentRequestId: string,
  ): Promise<AuditTimelineResponseDto> {
    const timeline = await this.auditService.getTimeline(
      workspace.workspaceId,
      workspace.userSubject,
      paymentRequestId,
    );
    return toAuditTimelineResponse(timeline);
  }
}
