export const INVITE_NOTIFIER = Symbol('INVITE_NOTIFIER');

/**
 * Outcome of a best-effort invite email.
 * - `sent`: the provider accepted the message (not a delivery guarantee).
 * - `skipped`: no email was attempted (provider disabled or rate-capped).
 * - `failed`: the provider was attempted and errored; the owner should share
 *   the invite message manually.
 */
export type InviteEmailOutcome = 'sent' | 'skipped' | 'failed';

export type InviteEmail = {
  /** Normalized recipient address. Never logged. */
  to: string;
  workspaceName: string;
  roleLabel: string;
  /** One sentence on what the role can do, shown under the role in the email. */
  roleSummary: string;
};

export type InviteNotifier = {
  send(invite: InviteEmail): Promise<InviteEmailOutcome>;
};
