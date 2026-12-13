import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { ReceiptAnchorStatuses } from '../domain/receipt-anchor-status';
import type { ReceiptRecord } from '../domain/receipt';
import type {
  CreateReceiptInput,
  ReceiptRepository,
  UpdateReceiptAnchorInput,
  UpdateReceiptBatchInput,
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
      return this.clone(this.byId.get(existing)!);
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
      anchorStatus: ReceiptAnchorStatuses.UNANCHORED,
      anchorReference: null,
      anchorDetail: null,
      anchoredAt: null,
      createdAt: new Date(),
    };
    this.byId.set(row.id, row);
    this.byPaymentRequestId.set(row.paymentRequestId, row.id);
    this.byTransactionId.set(row.transactionId, row.id);
    return this.clone(row);
  }

  async updateAnchor(
    input: UpdateReceiptAnchorInput,
  ): Promise<ReceiptRecord | null> {
    const row = this.byId.get(input.id);
    if (!row) {
      return null;
    }
    const next: ReceiptRecord = {
      ...row,
      reasonCodes: [...row.reasonCodes],
      anchorStatus: input.anchorStatus,
      anchorReference: input.anchorReference,
      anchorDetail: input.anchorDetail,
      anchoredAt: input.anchoredAt,
    };
    this.byId.set(next.id, next);
    return this.clone(next);
  }

  async updateBatchAnchor(input: UpdateReceiptBatchInput): Promise<number> {
    let count = 0;
    for (const id of input.ids) {
      const row = this.byId.get(id);
      if (!row || row.anchorStatus === ReceiptAnchorStatuses.ANCHORED) {
        continue;
      }
      await this.updateAnchor({ ...input, id });
      count += 1;
    }
    return count;
  }

  async findById(id: string): Promise<ReceiptRecord | null> {
    const row = this.byId.get(id);
    return row ? this.clone(row) : null;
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

  async listByWorkspace(workspaceId: string): Promise<ReceiptRecord[]> {
    return [...this.byId.values()]
      .filter((row) => row.workspaceId === workspaceId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((row) => this.clone(row));
  }

  private clone(row: ReceiptRecord): ReceiptRecord {
    return { ...row, reasonCodes: [...row.reasonCodes] };
  }
}
