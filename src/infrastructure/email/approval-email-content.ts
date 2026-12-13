import type { ApprovalEmail } from '../../modules/approvals/ports/approval-email.port';
import { formatAmount } from '../../modules/payments/domain/format-amount';
import { sanitizeWorkspaceName } from './invite-email-content';

// Fixed subject on purpose: no user-controlled text.
export const APPROVAL_SUBJECT = 'A payment is waiting for your approval';

export function approvalsUrl(consoleBaseUrl: string): string {
  return `${consoleBaseUrl.trim().replace(/\/+$/, '')}/approvals`;
}

/** Plain text, so user-controlled names cannot inject markup or links. */
export function buildApprovalText(email: ApprovalEmail, url: string): string {
  // Strips line breaks and control characters and caps the length.
  const clean = sanitizeWorkspaceName;
  return [
    'An AI agent asked to pay, and your policy sent it to a person.',
    '',
    `Amount:   ${clean(formatAmount(email.amountBaseUnits, email.asset))}`,
    `Network:  ${clean(email.network)}`,
    `Provider: ${clean(email.providerId)}`,
    `Agent:    ${clean(email.agentName)}`,
    `Expires:  ${email.expiresAt.toISOString().slice(0, 16).replace('T', ' ')} UTC`,
    '',
    `Review it: ${url}`,
    '',
    'Nothing is paid unless someone approves. You cannot approve by replying to this email.',
  ].join('\n');
}
