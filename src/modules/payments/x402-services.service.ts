import { Inject, Injectable } from '@nestjs/common';
import { decodePaymentRequiredHeader } from '@x402/core/http';
import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';
import { apiKeyMayActForAgent } from '../identity/api-key-principal';
import type { WorkspaceAccess } from '../identity/ports/workspace-access.port';
import { WORKSPACE_ACCESS } from '../identity/ports/workspace-access.port';
import { WorkspacePermissions } from '../identity/workspace-permissions';
import { ProvidersService } from '../providers/providers.service';
import { selectRequirement, X402_NETWORK } from './domain/x402-service';
import {
  TRANSACTION_REPOSITORY,
  type TransactionRepository,
} from './ports/transaction.repository';
import {
  X402_ATTEMPT_REPOSITORY,
  type X402AttemptRepository,
} from './ports/x402-attempt.repository';
import {
  PAID_SERVICE_CLIENT,
  type PaidServiceClient,
} from './ports/x402-service.ports';

/** Quoting a URL service and reading what it delivered. Never pays. */
@Injectable()
export class X402ServicesService {
  constructor(
    @Inject(WORKSPACE_ACCESS) private readonly workspaceAccess: WorkspaceAccess,
    private readonly providers: ProvidersService,
    @Inject(TRANSACTION_REPOSITORY)
    private readonly transactions: TransactionRepository,
    @Inject(X402_ATTEMPT_REPOSITORY)
    private readonly attempts: X402AttemptRepository,
    @Inject(PAID_SERVICE_CLIENT) private readonly client: PaidServiceClient,
  ) {}

  async quote(command: {
    workspaceId: string;
    userSubject: string;
    serviceId: string;
  }) {
    await this.workspaceAccess.assertCan(
      command.userSubject,
      command.workspaceId,
      WorkspacePermissions.PREFLIGHT_RUN,
    );
    const found = await this.providers.findUrlService(
      command.workspaceId,
      command.serviceId,
    );
    if (!found) {
      throw new AppError(
        ErrorCodes.SERVICE_NOT_FOUND,
        'URL service not found',
        404,
      );
    }
    const deny = (message: string) =>
      new AppError(ErrorCodes.PAYMENT_SETTLEMENT_DENIED, message, 409);
    if (!found.providerActive || found.service.status !== 'ACTIVE')
      throw deny('Service is not active');
    let required;
    try {
      const response = await this.client.get(found.service.endpointUrl!);
      const header = response.headers['payment-required'];
      if (response.status !== 402 || !header)
        throw new Error(`HTTP ${response.status}`);
      required = decodePaymentRequiredHeader(header);
    } catch {
      throw deny('Service did not return a usable payment request');
    }
    const choice = selectRequirement(required, {
      payTo: found.service.payTo,
      maxPrice: found.service.maxPriceBaseUnits!,
    });
    if ('reason' in choice) throw deny(choice.reason);
    return {
      amountBaseUnits: choice.requirement.amount,
      asset: 'USDC' as const,
      network: X402_NETWORK,
      payTo: found.service.payTo,
    };
  }

  async delivery(command: {
    workspaceId: string;
    userSubject: string;
    transactionId: string;
    apiKeyAgentId?: string | null;
  }) {
    await this.workspaceAccess.assertCan(
      command.userSubject,
      command.workspaceId,
      WorkspacePermissions.PAYMENTS_READ,
    );
    const notFound = () =>
      new AppError(ErrorCodes.TRANSACTION_NOT_FOUND, 'Delivery not found', 404);
    const row = await this.transactions.findById(command.transactionId);
    if (
      !row ||
      row.workspaceId !== command.workspaceId ||
      !apiKeyMayActForAgent(command.apiKeyAgentId, row.agentId)
    ) {
      throw notFound();
    }
    const attempt = await this.attempts.find(row.paymentRequestId);
    if (!attempt || attempt.httpStatus === null) throw notFound();
    return {
      httpStatus: attempt.httpStatus,
      contentType: attempt.contentType,
      body: attempt.responseBody,
      error: attempt.deliveryError,
    };
  }
}
