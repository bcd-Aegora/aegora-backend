import { createHash } from 'node:crypto';
import type { Decision } from '../../policies/domain/decision';

/** Fields hashed into an immutable off-chain receipt identity. */
export type ReceiptEvidence = {
  paymentRequestId: string;
  transactionId: string;
  requestFingerprint: string;
  policyVersion: number;
  policyHash: string;
  decision: Decision;
  reasonCodes: readonly string[];
  approvalId: string | null;
  settlementReference: string | null;
  amountBaseUnits: string;
  asset: string;
  network: string;
  providerId: string;
  correlationId: string | null;
};

/**
 * Deterministic SHA-256 over a stable JSON encoding (sorted keys, sorted reasons).
 * Hex digest without `0x` prefix — matching other off-chain hashes in the control plane.
 */
export function computeReceiptHash(evidence: ReceiptEvidence): string {
  const payload = {
    approvalId: evidence.approvalId,
    amountBaseUnits: evidence.amountBaseUnits,
    asset: evidence.asset,
    correlationId: evidence.correlationId,
    decision: evidence.decision,
    network: evidence.network,
    paymentRequestId: evidence.paymentRequestId,
    policyHash: evidence.policyHash,
    policyVersion: evidence.policyVersion,
    providerId: evidence.providerId,
    reasonCodes: [...evidence.reasonCodes].sort(),
    requestFingerprint: evidence.requestFingerprint,
    settlementReference: evidence.settlementReference,
    transactionId: evidence.transactionId,
  };
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}
