import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { ReceiptRecord } from '../domain/receipt';
import type {
  CreateReceiptInput,
  ReceiptRepository,
} from '../ports/receipt.repository';

@Injectable()
export class InMemoryReceiptRepository implements ReceiptRepository {
  private readonly byId = new Map<string, ReceiptRecord>();
  private readonly byPaymentRequestId = new Map<string, string>();
  private readonly byTransactionId = new Map<string, string>();

  reset(): void {
    this.byId.clear();
    this.byPaymentRequestId.clear();
    this.byTransactionId.clear();
  }

  async create(input: CreateReceiptInput): Promise<ReceiptRecord> {
    const existing = this.byPaymentRequestId.get(input.paymentRequestId);
    if (existing) {
      return this.byId.get(existing)!;
    }
    const row: ReceiptRecord = {
      id: randomUUID(),
      workspaceId: input.workspaceId,
      agentId: input.agentId,
      paymentRequestId: input.paymentRequestId,
      transactionId: input.transactionId,
      receiptHash: input.receiptHash,
      requestFingerprint: input.requestFingerprint,
      policyVersion: input.policyVersion,
      policyHash: input.policyHash,
      decision: input.decision,
      reasonCodes: [...input.reasonCodes],
      approvalId: input.approvalId,
      settlementReference: input.settlementReference,
      amountBaseUnits: input.amountBaseUnits,
      asset: input.asset,
      network: input.network,
      providerId: input.providerId,
      correlationId: input.correlationId,
      createdAt: new Date(),
    };
    this.byId.set(row.id, row);
    this.byPaymentRequestId.set(row.paymentRequestId, row.id);
    this.byTransactionId.set(row.transactionId, row.id);
    return { ...row, reasonCodes: [...row.reasonCodes] };
  }

  async findById(id: string): Promise<ReceiptRecord | null> {
    const row = this.byId.get(id);
    return row ? { ...row, reasonCodes: [...row.reasonCodes] } : null;
  }

  async findByPaymentRequestId(
    paymentRequestId: string,
  ): Promise<ReceiptRecord | null> {
    const id = this.byPaymentRequestId.get(paymentRequestId);
    return id ? this.findById(id) : null;
  }

  async findByTransactionId(
    transactionId: string,
  ): Promise<ReceiptRecord | null> {
    const id = this.byTransactionId.get(transactionId);
    return id ? this.findById(id) : null;
  }
}
