import { Controller, Get, Param, Post } from '@nestjs/common';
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
import { AllowApiKeys } from '../identity/allow-api-keys.decorator';
import {
  ReceiptBatchResponseDto,
  ReceiptProofResponseDto,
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

  @Post('anchor-batch')
  @ApiOperation({
    summary:
      'Anchor pending receipts under one Merkle root. Requires chain-sync:manage and EVIDENCE_ANCHOR_MODE=rpc-v2-batch.',
  })
  @ApiCreatedResponse({ type: ReceiptBatchResponseDto })
  async anchorBatch(
    @CurrentWorkspace() workspace: WorkspaceContext,
  ): Promise<ReceiptBatchResponseDto> {
    return this.receiptsService.anchorPending(
      workspace.workspaceId,
      workspace.userSubject,
    );
  }

  @Get(':id/proof')
  @AllowApiKeys()
  @ApiOperation({ summary: 'Merkle proof for a batch-anchored receipt' })
  @ApiOkResponse({ type: ReceiptProofResponseDto })
  async getProof(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Param('id') id: string,
  ): Promise<ReceiptProofResponseDto> {
    return this.receiptsService.getProof(
      workspace.workspaceId,
      workspace.userSubject,
      id,
    );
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
