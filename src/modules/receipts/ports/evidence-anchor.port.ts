import type { ReceiptAnchorStatus } from '../domain/receipt-anchor-status';

export const EVIDENCE_ANCHOR_PORT = Symbol('EVIDENCE_ANCHOR_PORT');

export type EvidenceAnchorResult = {
  status: ReceiptAnchorStatus;
  /** Local mark (`inprocess:…`) or on-chain tx hash — never invented when rpc is unavailable. */
  reference: string | null;
  detail: string | null;
};

export type EvidenceAnchorContext = {
  /** Receipt business key; Protocol V2 keys evidence by payment request, not by hash alone. */
  paymentRequestId: string;
};

export type EvidenceAnchorPort = {
  mode(): string;
  /**
   * Attempt to record `receiptHash` as evidence.
   * Must not throw for missing config when mode cannot run — return UNANCHORED instead.
   */
  anchor(
    receiptHash: string,
    context?: EvidenceAnchorContext,
  ): Promise<EvidenceAnchorResult>;
};
