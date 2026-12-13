export const OPS_ACTIVITY_READER = Symbol('OPS_ACTIVITY_READER');

export type OpsChainSyncSummary = {
  pending: number;
  processing: number;
  failed: number;
  /** PENDING or PROCESSING jobs not updated for over 5 minutes. */
  stuck: number;
  oldestOpenCreatedAt: Date | null;
};

export type OpsPaymentSummary = {
  /** Transactions created in the window, by status. */
  byStatus: Record<
    'CREATED' | 'SUBMITTED' | 'SETTLED' | 'FAILED' | 'UNCERTAIN',
    number
  >;
  /** Every UNCERTAIN transaction in the workspace, newest first (at most 10): needs reconciling. */
  uncertain: Array<{
    id: string;
    paymentRequestId: string;
    amountBaseUnits: string;
    asset: string;
    createdAt: Date;
  }>;
  /** `SUBMITTED` for over 5 minutes, however old. */
  stuckSubmitted: number;
};

export type OpsWebhookSummary = {
  /** Deliveries created in the window that gave up. */
  failed: number;
  /** Deliveries created in the window that failed and will be retried. */
  retrying: number;
};

/** Workspace activity the status page summarizes. */
export interface OpsActivityReader {
  chainSync(workspaceId: string, now: Date): Promise<OpsChainSyncSummary>;
  payments(
    workspaceId: string,
    since: Date,
    now: Date,
  ): Promise<OpsPaymentSummary>;
  webhooks(workspaceId: string, since: Date): Promise<OpsWebhookSummary>;
}
