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
  ReceiptResponseDto,
  toReceiptResponse,
} from './dto/receipt-response.dto';
import { ReceiptsService } from './receipts.service';

@ApiTags('receipts')
@ApiBearerAuth()
@ApiSecurity('workspace-id')
@Controller('receipts')
export class ReceiptsController {
  constructor(private readonly receiptsService: ReceiptsService) {}

  @Get()
  @AllowApiKeys()
  @ApiOperation({ summary: 'List settlement receipts in the workspace' })
  @ApiOkResponse({ type: ReceiptResponseDto, isArray: true })
  async list(
    @CurrentWorkspace() workspace: WorkspaceContext,
  ): Promise<ReceiptResponseDto[]> {
    const rows = await this.receiptsService.list(
      workspace.workspaceId,
      workspace.userSubject,
    );
    return rows.map(toReceiptResponse);
  }

  @Get('by-payment-request/:paymentRequestId')
  @AllowApiKeys()
  @ApiOperation({
    summary: 'Get the receipt for a payment request (if settle produced one)',
  })
  @ApiOkResponse({ type: ReceiptResponseDto })
  async getByPaymentRequest(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Param('paymentRequestId') paymentRequestId: string,
  ): Promise<ReceiptResponseDto> {
    const row = await this.receiptsService.getByPaymentRequestId(
      workspace.workspaceId,
      workspace.userSubject,
      paymentRequestId,
    );
    return toReceiptResponse(row);
  }

  @Get(':id')
  @AllowApiKeys()
  @ApiOperation({ summary: 'Get a settlement receipt by id' })
  @ApiOkResponse({ type: ReceiptResponseDto })
  async getById(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Param('id') id: string,
  ): Promise<ReceiptResponseDto> {
    const row = await this.receiptsService.getById(
      workspace.workspaceId,
      workspace.userSubject,
      id,
    );
    return toReceiptResponse(row);
  }
}
