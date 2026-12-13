export const APPROVAL_ALERTS = Symbol('APPROVAL_ALERTS');

export type ApprovalRequested = {
  workspaceId: string;
  approvalId: string;
  paymentRequestId: string;
  agentName: string;
  amountBaseUnits: string;
  asset: string;
  network: string;
  providerId: string;
  reasonCodes: string[];
  expiresAt: Date;
};

export type ApprovalAlerts = {
  /** Tells approvers a payment is waiting. Best-effort. */
  requested(input: ApprovalRequested): Promise<void>;
};
