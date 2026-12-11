import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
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
import { SettlePaymentDto } from './dto/settle-payment.dto';
import { SubmitApprovalSignatureDto } from './dto/submit-approval-signature.dto';
import {
  TransactionResponseDto,
  toTransactionResponse,
} from './dto/transaction-response.dto';
import { PaymentsService } from './payments.service';

@ApiTags('payments')
@ApiBearerAuth()
@ApiSecurity('workspace-id')
@Controller('payments')
export class PaymentsController {
  constructor(private readonly paymentsService: PaymentsService) {}

  @Post('settle')
  @ApiOperation({
    summary:
      'Authorize and settle an ALLOW or approved REVIEW payment through PaymentManager and SpendVault.',
  })
  @ApiCreatedResponse({ type: TransactionResponseDto })
  async settle(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Body() body: SettlePaymentDto,
  ): Promise<TransactionResponseDto> {
    const row = await this.paymentsService.settle({
      workspaceId: workspace.workspaceId,
      userSubject: workspace.userSubject,
      paymentRequestId: body.paymentRequestId,
    });
    return toTransactionResponse(row);
  }

  @Get('approvals/:id/signing-data')
  @ApiOperation({
    summary: 'Get the exact EIP-712 payload for Workspace Approver signatures',
  })
  @ApiOkResponse()
  async getApprovalSigningData(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Param('id') id: string,
  ) {
    return this.paymentsService.getApprovalSigningData(
      workspace.workspaceId,
      workspace.userSubject,
      id,
    );
  }

  @Post('approvals/:id/signatures')
  @ApiOperation({ summary: 'Submit a verified Workspace Approver signature' })
  @ApiOkResponse()
  async submitApprovalSignature(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Param('id') id: string,
    @Body() body: SubmitApprovalSignatureDto,
  ) {
    return this.paymentsService.submitApprovalSignature({
      workspaceId: workspace.workspaceId,
      userSubject: workspace.userSubject,
      approvalId: id,
      signerAddress: body.signerAddress,
      signature: body.signature,
    });
  }

  @Post('transactions/:id/reconcile')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Finish a SUBMITTED or UNCERTAIN transaction from the chain record. Never pays. Needs on-chain settlement.',
  })
  @ApiOkResponse({ type: TransactionResponseDto })
  async reconcile(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Param('id') id: string,
  ): Promise<TransactionResponseDto> {
    const row = await this.paymentsService.reconcile({
      workspaceId: workspace.workspaceId,
      userSubject: workspace.userSubject,
      transactionId: id,
    });
    return toTransactionResponse(row);
  }

  @Get('transactions')
  @ApiOperation({ summary: 'List settlement transactions in the workspace' })
  @ApiOkResponse({ type: TransactionResponseDto, isArray: true })
  async list(
    @CurrentWorkspace() workspace: WorkspaceContext,
  ): Promise<TransactionResponseDto[]> {
    const rows = await this.paymentsService.list(
      workspace.workspaceId,
      workspace.userSubject,
    );
    return rows.map(toTransactionResponse);
  }

  @Get('transactions/:id')
  @ApiOperation({ summary: 'Get one settlement transaction by id' })
  @ApiOkResponse({ type: TransactionResponseDto })
  async get(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Param('id') id: string,
  ): Promise<TransactionResponseDto> {
    const row = await this.paymentsService.get(
      workspace.workspaceId,
      workspace.userSubject,
      id,
    );
    return toTransactionResponse(row);
  }
}
