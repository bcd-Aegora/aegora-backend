import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppError } from '../../../app/errors/app-error';
import { ErrorCodes } from '../../../app/errors/error-codes';
import { ProvidersService } from '../../providers/providers.service';
import { X402_NETWORK } from '../domain/x402-service';
import type { PaidServiceGate } from '../ports/paid-service-gate.port';
import type { SettlementContext } from '../ports/settlement-context.port';

@Injectable()
export class X402PaidServiceGate implements PaidServiceGate {
  constructor(
    private readonly config: ConfigService,
    private readonly providers: ProvidersService,
  ) {}

  async assertPayable(context: SettlementContext): Promise<void> {
    const found = await this.providers.findUrlService(
      context.workspaceId,
      context.providerId,
    );
    if (!found) return;
    const deny = (message: string) =>
      new AppError(ErrorCodes.PAYMENT_SETTLEMENT_DENIED, message, 409);
    const env = (name: string) => this.config.get<string>(name)?.trim() ?? '';
    const mode = env('PAYMENT_MANAGER_MODE').toLowerCase() || 'inprocess';
    if (
      mode !== 'inprocess' ||
      env('PAYMENT_ADAPTER').toLowerCase() !== 'x402' ||
      env('PAYMENT_SIGNER_MODE').toLowerCase() !== 'env' ||
      !/^0x[a-fA-F0-9]{64}$/.test(env('PAYMENT_SIGNER_PRIVATE_KEY')) ||
      !env('BLOCKCHAIN_RPC_URL')
    ) {
      throw deny('This server is not configured to pay URL services');
    }
    if (!found.providerActive || found.service.status !== 'ACTIVE') {
      throw deny('Service is not active');
    }
    if (context.asset !== 'USDC' || context.network !== X402_NETWORK) {
      throw deny('URL services are paid only in USDC on eip155:84532');
    }
  }
}
