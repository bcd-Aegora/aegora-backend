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
import { AllowApiKeys } from '../identity/allow-api-keys.decorator';
import { SettlePaymentDto } from './dto/settle-payment.dto';
import {
  TransactionResponseDto,
  toTransactionResponse,
} from './dto/transaction-response.dto';
import { PaymentsService } from './payments.service';
import { DeliveryResponseDto } from './dto/x402.dto';
import { X402ServicesService } from './x402-services.service';

@ApiTags('payments')
@ApiBearerAuth()
@ApiSecurity('workspace-id')
@Controller('payments')
export class PaymentsController {
  constructor(
    private readonly paymentsService: PaymentsService,
    private readonly x402Services: X402ServicesService,
  ) {}

  @Post('settle')
  @AllowApiKeys()
  @ApiOperation({
    summary:
      'Settle a payment request after ALLOW (or approved REVIEW). With PAYMENT_MANAGER_MODE=rpc-v2, 409 CHAIN_SYNC_PENDING while the agent, policy or provider is still syncing to the on-chain Registry (retry shortly), and 409 CHAIN_SYNC_FAILED when that sync failed or never ran.',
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
      apiKeyAgentId: workspace.apiKeyAgentId ?? null,
    });
    return toTransactionResponse(row);
  }

  @Post('transactions/:id/reconcile')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Finish a SUBMITTED or UNCERTAIN transaction from the chain record. Never pays. Needs a payment path that keeps a record.',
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
  @AllowApiKeys()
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
  @AllowApiKeys()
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

  @Get('transactions/:id/delivery')
  @AllowApiKeys()
  @ApiOperation({
    summary: 'The response a URL service returned for this payment',
  })
  @ApiOkResponse({ type: DeliveryResponseDto })
  delivery(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Param('id') id: string,
  ): Promise<DeliveryResponseDto> {
    return this.x402Services.delivery({
      workspaceId: workspace.workspaceId,
      userSubject: workspace.userSubject,
      transactionId: id,
      apiKeyAgentId: workspace.apiKeyAgentId ?? null,
    });
  }
}
