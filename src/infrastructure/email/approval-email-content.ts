import type { ApprovalEmail } from '../../modules/approvals/ports/approval-email.port';
import { sanitizeWorkspaceName } from './invite-email-content';

// Fixed subject on purpose: no user-controlled text.
export const APPROVAL_SUBJECT = 'A payment is waiting for your approval';

const USDC_DECIMALS = 6;

/** String arithmetic only: money never goes through a JS number. */
export function formatAmount(baseUnits: string, asset: string): string {
  if (asset !== 'USDC' || !/^\d+$/.test(baseUnits)) {
    return `${baseUnits} base units of ${asset}`;
  }
  const padded = baseUnits.padStart(USDC_DECIMALS + 1, '0');
  const whole = padded.slice(0, -USDC_DECIMALS);
  const fraction = padded.slice(-USDC_DECIMALS).replace(/0+$/, '');
  return `${fraction ? `${whole}.${fraction}` : whole} ${asset}`;
}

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
