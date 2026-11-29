/**
 * Compact, secret-free fields for preflight/settle logs.
 * Never put Authorization headers, private keys, or raw tokens here.
 */
export type GovernanceEvent = {
  event:
    | 'preflight.evaluated'
    | 'payment.settled'
    | 'payment.failed'
    | 'payment.uncertain';
  workspaceId: string;
  correlationId: string | null;
  decision?: string;
  reasonCodes?: readonly string[];
  paymentRequestId?: string | null;
  policyVersion?: number;
  transactionId?: string;
  transactionStatus?: string;
};

const ALLOWED_KEYS = new Set<keyof GovernanceEvent>([
  'event',
  'workspaceId',
  'correlationId',
  'decision',
  'reasonCodes',
  'paymentRequestId',
  'policyVersion',
  'transactionId',
  'transactionStatus',
]);

/** Stable single-line JSON for Nest ConsoleLogger (json mode). */
export function formatGovernanceEvent(fields: GovernanceEvent): string {
  const safe: Record<string, unknown> = {};
  for (const key of ALLOWED_KEYS) {
    const value = fields[key];
    if (value !== undefined) {
      safe[key] = value;
    }
  }
  return JSON.stringify(safe);
}
