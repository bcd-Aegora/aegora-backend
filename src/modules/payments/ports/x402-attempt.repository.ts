export const X402_ATTEMPT_REPOSITORY = Symbol('X402_ATTEMPT_REPOSITORY');
export type X402Delivery = {
  httpStatus: number;
  contentType: string | null;
  responseBody: string | null;
  responseHash: string;
  deliveryError: string | null;
  settlementTx: string | null;
};
export type X402Attempt = {
  paymentRequestId: string;
  payerAddress: string | null;
  nonce: string | null;
  validBefore: Date | null;
} & { [K in keyof X402Delivery]: X402Delivery[K] | null };
export type X402AttemptRepository = {
  /** True only for the caller that created the row. Only that caller may send. */
  claim(input: {
    paymentRequestId: string;
    payerAddress: string;
    nonce: string;
    validBefore: Date;
  }): Promise<boolean>;
  /** Creates a row without a nonce, so nothing can be sent. False if a row exists. */
  close(paymentRequestId: string): Promise<boolean>;
  find(paymentRequestId: string): Promise<X402Attempt | null>;
  saveDelivery(paymentRequestId: string, delivery: X402Delivery): Promise<void>;
};
