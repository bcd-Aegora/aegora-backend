import { Injectable } from '@nestjs/common';
import { ReceiptAnchorStatuses } from '../domain/receipt-anchor-status';
import type {
  EvidenceAnchorPort,
  EvidenceAnchorResult,
} from '../ports/evidence-anchor.port';

/**
 * Local evidence mark only — not an on-chain registry call.
 * Reference prefix `inprocess:` makes the honesty boundary obvious in APIs/UI.
 */
@Injectable()
export class InProcessEvidenceAnchorAdapter implements EvidenceAnchorPort {
  mode(): string {
    return 'inprocess';
  }

  async anchor(
    paymentId: string,
    receiptHash: string,
  ): Promise<EvidenceAnchorResult> {
    return {
      status: ReceiptAnchorStatuses.ANCHORED,
      reference: `inprocess:${paymentId}:${receiptHash}`,
      detail: 'Local evidence mark (not an on-chain transaction)',
    };
  }
}
