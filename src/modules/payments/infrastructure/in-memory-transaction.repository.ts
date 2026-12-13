import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { TransactionRecord } from '../domain/transaction';
import {
  TransactionStatuses,
  isTerminalTransactionStatus,
} from '../domain/transaction-status';
import type {
  CompleteTransactionInput,
  CreateTransactionInput,
  TransactionRepository,
} from '../ports/transaction.repository';

@Injectable()
export class InMemoryTransactionRepository implements TransactionRepository {
  private readonly byId = new Map<string, TransactionRecord>();
  private readonly byPaymentRequestId = new Map<string, string>();
  /** Monotonic clock so same-tick creates still sort newest-first. */
  private nextMs = Date.parse('2026-11-11T12:00:00.000Z');

  clear(): void {
    this.byId.clear();
    this.byPaymentRequestId.clear();
    this.nextMs = Date.parse('2026-11-11T12:00:00.000Z');
  }

  async findByPaymentRequestId(
    paymentRequestId: string,
  ): Promise<TransactionRecord | null> {
    const id = this.byPaymentRequestId.get(paymentRequestId);
    return id ? clone(this.byId.get(id)!) : null;
  }

  async findById(id: string): Promise<TransactionRecord | null> {
    const row = this.byId.get(id);
    return row ? clone(row) : null;
  }

  async listByWorkspace(workspaceId: string): Promise<TransactionRecord[]> {
    return [...this.byId.values()]
      .filter((row) => row.workspaceId === workspaceId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map(clone);
  }

  async listUnfinished(input: {
    submittedBefore: Date;
    createdAfter: Date | null;
    limit: number;
  }): Promise<TransactionRecord[]> {
    return [...this.byId.values()]
      .filter(
        (row) =>
          (row.status === TransactionStatuses.SUBMITTED ||
            row.status === TransactionStatuses.UNCERTAIN) &&
          row.submittedAt !== null &&
          row.submittedAt <= input.submittedBefore &&
          (!input.createdAfter || row.createdAt > input.createdAfter),
      )
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .slice(0, input.limit)
      .map(clone);
  }

  async create(input: CreateTransactionInput): Promise<TransactionRecord> {
    const existing = this.byPaymentRequestId.get(input.paymentRequestId);
    if (existing) {
      return clone(this.byId.get(existing)!);
    }

    const now = new Date(this.nextMs++);
    const record: TransactionRecord = {
      id: randomUUID(),
      workspaceId: input.workspaceId,
      agentId: input.agentId,
      paymentRequestId: input.paymentRequestId,
      amountBaseUnits: input.amountBaseUnits,
      asset: input.asset,
      network: input.network,
      providerId: input.providerId,
      status: TransactionStatuses.CREATED,
      settlementReference: null,
      failureDetail: null,
      createdBySubject: input.createdBySubject,
      correlationId: input.correlationId,
      submittedAt: null,
      completedAt: null,
      createdAt: now,
      updatedAt: now,
      decision: null,
      reasonCodes: [],
      policyVersion: null,
      policyHash: null,
      approvalId: null,
    };
    this.byId.set(record.id, record);
    this.byPaymentRequestId.set(record.paymentRequestId, record.id);
    return clone(record);
  }

  async markSubmitted(
    id: string,
    submittedAt: Date,
  ): Promise<TransactionRecord | null> {
    const row = this.byId.get(id);
    if (!row || row.status !== TransactionStatuses.CREATED) {
      return null;
    }
    row.status = TransactionStatuses.SUBMITTED;
    row.submittedAt = submittedAt;
    row.updatedAt = new Date();
    return clone(row);
  }

  async complete(
    input: CompleteTransactionInput,
  ): Promise<TransactionRecord | null> {
    const row = this.byId.get(input.id);
    if (!row || isTerminalTransactionStatus(row.status)) {
      return null;
    }
    row.status = input.status;
    row.settlementReference = input.settlementReference;
    row.failureDetail = input.failureDetail;
    row.completedAt = input.completedAt;
    row.updatedAt = new Date();
    return clone(row);
  }
}

function clone(row: TransactionRecord): TransactionRecord {
  return { ...row, reasonCodes: [...row.reasonCodes] };
}
