export const CHAIN_SYNC_DISPATCHER = Symbol('CHAIN_SYNC_DISPATCHER');

/** Puts a stored chain-sync job on the worker queue. */
export type ChainSyncDispatcher = {
  /**
   * @param options.again a new queue entry for a job dispatched before
   *   (retry, sweep): the first dispatch's entry may still be held by the queue.
   * @returns false when the queue refused; the job stays PENDING for the sweeper.
   */
  dispatch(syncJobId: string, options?: { again?: boolean }): Promise<boolean>;
};
