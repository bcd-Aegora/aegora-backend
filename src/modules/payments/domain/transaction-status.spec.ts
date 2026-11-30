import {
  TransactionStatuses,
  canTransitionTransactionStatus,
  isTerminalTransactionStatus,
} from './transaction-status';

describe('transaction status transitions', () => {
  it('allows CREATED to SUBMITTED only', () => {
    expect(
      canTransitionTransactionStatus(
        TransactionStatuses.CREATED,
        TransactionStatuses.SUBMITTED,
      ),
    ).toBe(true);
    expect(
      canTransitionTransactionStatus(
        TransactionStatuses.CREATED,
        TransactionStatuses.SETTLED,
      ),
    ).toBe(false);
  });

  it('allows SUBMITTED to terminal outcomes including UNCERTAIN', () => {
    expect(
      canTransitionTransactionStatus(
        TransactionStatuses.SUBMITTED,
        TransactionStatuses.SETTLED,
      ),
    ).toBe(true);
    expect(
      canTransitionTransactionStatus(
        TransactionStatuses.SUBMITTED,
        TransactionStatuses.FAILED,
      ),
    ).toBe(true);
    expect(
      canTransitionTransactionStatus(
        TransactionStatuses.SUBMITTED,
        TransactionStatuses.UNCERTAIN,
      ),
    ).toBe(true);
  });

  it('lets reconciliation finish an UNCERTAIN payment', () => {
    for (const to of [
      TransactionStatuses.SETTLED,
      TransactionStatuses.FAILED,
    ]) {
      expect(
        canTransitionTransactionStatus(TransactionStatuses.UNCERTAIN, to),
      ).toBe(true);
    }
  });

  it('treats only SETTLED and FAILED as terminal', () => {
    expect(isTerminalTransactionStatus(TransactionStatuses.SETTLED)).toBe(true);
    expect(isTerminalTransactionStatus(TransactionStatuses.FAILED)).toBe(true);
    expect(isTerminalTransactionStatus(TransactionStatuses.UNCERTAIN)).toBe(
      false,
    );
    expect(isTerminalTransactionStatus(TransactionStatuses.SUBMITTED)).toBe(
      false,
    );
  });
});
