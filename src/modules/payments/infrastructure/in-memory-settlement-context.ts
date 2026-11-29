import { Injectable } from '@nestjs/common';
import type {
  SettlementContext,
  SettlementContextPort,
} from '../ports/settlement-context.port';

@Injectable()
export class InMemorySettlementContext implements SettlementContextPort {
  private readonly byId = new Map<string, SettlementContext>();

  clear(): void {
    this.byId.clear();
  }

  seed(context: SettlementContext): void {
    this.byId.set(context.paymentRequestId, { ...context });
  }

  async findByPaymentRequestId(
    paymentRequestId: string,
  ): Promise<SettlementContext | null> {
    const row = this.byId.get(paymentRequestId);
    return row ? { ...row } : null;
  }
}
