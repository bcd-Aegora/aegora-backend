export const TransactionStatuses = {
  CREATED: 'CREATED',
  SUBMITTED: 'SUBMITTED',
  SETTLED: 'SETTLED',
  FAILED: 'FAILED',
  UNCERTAIN: 'UNCERTAIN',
} as const;

export type TransactionStatus =
  (typeof TransactionStatuses)[keyof typeof TransactionStatuses];

const allowedTransitions: Record<
  TransactionStatus,
  readonly TransactionStatus[]
> = {
  CREATED: [TransactionStatuses.SUBMITTED],
  SUBMITTED: [
    TransactionStatuses.SETTLED,
    TransactionStatuses.FAILED,
    TransactionStatuses.UNCERTAIN,
  ],
  SETTLED: [],
  FAILED: [],
  // Only reconciliation, once the outcome is established.
  UNCERTAIN: [TransactionStatuses.SETTLED, TransactionStatuses.FAILED],
};

export function canTransitionTransactionStatus(
  from: TransactionStatus,
  to: TransactionStatus,
): boolean {
  return allowedTransitions[from].includes(to);
}

export function isTerminalTransactionStatus(
  status: TransactionStatus,
): boolean {
  return (
    status === TransactionStatuses.SETTLED ||
    status === TransactionStatuses.FAILED
  );
}
