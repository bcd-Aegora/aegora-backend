export const APPROVAL_EMAIL_NOTIFIER = Symbol('APPROVAL_EMAIL_NOTIFIER');

export type ApprovalEmail = {
  /** Never logged. */
  to: string;
  agentName: string;
  amountBaseUnits: string;
  asset: string;
  network: string;
  providerId: string;
  expiresAt: Date;
};

export type ApprovalEmailNotifier = {
  /** False when this deployment sends no approval email. */
  readonly enabled: boolean;
  send(email: ApprovalEmail): Promise<'sent' | 'failed'>;
};
