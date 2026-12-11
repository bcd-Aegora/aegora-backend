import { Injectable } from '@nestjs/common';
import { ReceiptAnchorStatuses } from '../domain/receipt-anchor-status';
import type {
  EvidenceAnchorPort,
  EvidenceAnchorResult,
} from '../ports/evidence-anchor.port';

/** Explicitly leave receipts unanchored (no local mark, no RPC). */
@Injectable()
export class OffEvidenceAnchorAdapter implements EvidenceAnchorPort {
  mode(): string {
    return 'off';
  }

  async anchor(
    _paymentId: string,
    _receiptHash: string,
  ): Promise<EvidenceAnchorResult> {
    return {
      status: ReceiptAnchorStatuses.UNANCHORED,
      reference: null,
      detail: 'EVIDENCE_ANCHOR_MODE=off',
    };
  }
}
