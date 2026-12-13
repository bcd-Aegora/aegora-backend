import type { TransactionRecord } from '../domain/transaction';
import type { TransactionStatus } from '../domain/transaction-status';

export const TRANSACTION_REPOSITORY = Symbol('TRANSACTION_REPOSITORY');

export type CreateTransactionInput = {
  workspaceId: string;
  agentId: string;
  paymentRequestId: string;
  amountBaseUnits: string;
  asset: string;
  network: string;
  providerId: string;
  createdBySubject: string;
  correlationId: string | null;
};

export type CompleteTransactionInput = {
  id: string;
  status: Extract<TransactionStatus, 'SETTLED' | 'FAILED' | 'UNCERTAIN'>;
  settlementReference: string | null;
  failureDetail: string | null;
  completedAt: Date;
};

export type TransactionRepository = {
  findByPaymentRequestId(
    paymentRequestId: string,
  ): Promise<TransactionRecord | null>;
  findById(id: string): Promise<TransactionRecord | null>;
  listByWorkspace(workspaceId: string): Promise<TransactionRecord[]>;
  /**
   * `SUBMITTED` or `UNCERTAIN` rows of every workspace, submitted at or before
   * `submittedBefore`, oldest first. `createdAfter` continues a previous page.
   */
  listUnfinished(input: {
    submittedBefore: Date;
    createdAfter: Date | null;
    limit: number;
  }): Promise<TransactionRecord[]>;
  create(input: CreateTransactionInput): Promise<TransactionRecord>;
  /** Null unless the transaction was still `CREATED`. */
  markSubmitted(
    id: string,
    submittedAt: Date,
  ): Promise<TransactionRecord | null>;
  /**
   * Records an outcome. Null when the transaction is missing or already
   * `SETTLED` or `FAILED`: a finished transaction is never overwritten.
   */
  complete(input: CompleteTransactionInput): Promise<TransactionRecord | null>;
};
