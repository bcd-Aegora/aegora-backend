import type {
  X402Attempt,
  X402AttemptRepository,
  X402Delivery,
} from '../ports/x402-attempt.repository';

export class InMemoryX402AttemptRepository implements X402AttemptRepository {
  private readonly rows = new Map<string, X402Attempt>();

  private insert(
    paymentRequestId: string,
    fields: Partial<X402Attempt>,
  ): boolean {
    if (this.rows.has(paymentRequestId)) return false;
    this.rows.set(paymentRequestId, {
      payerAddress: null,
      nonce: null,
      validBefore: null,
      httpStatus: null,
      contentType: null,
      responseBody: null,
      responseHash: null,
      deliveryError: null,
      settlementTx: null,
      ...fields,
      paymentRequestId,
    });
    return true;
  }
  claim(input: Parameters<X402AttemptRepository['claim']>[0]) {
    return Promise.resolve(this.insert(input.paymentRequestId, input));
  }
  close(paymentRequestId: string) {
    return Promise.resolve(this.insert(paymentRequestId, {}));
  }
  find(paymentRequestId: string) {
    const row = this.rows.get(paymentRequestId);
    return Promise.resolve(row ? { ...row } : null);
  }
  saveDelivery(paymentRequestId: string, delivery: X402Delivery) {
    const row = this.rows.get(paymentRequestId);
    if (row) Object.assign(row, delivery);
    return Promise.resolve();
  }
}
