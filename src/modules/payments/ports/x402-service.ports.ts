import type { PaymentRequired } from '@x402/core/types';
import type { GuardedResponse } from '../../../infrastructure/http/guarded-get';

export const PAID_SERVICE_CLIENT = Symbol('PAID_SERVICE_CLIENT');
export const PAYMENT_SIGNER = Symbol('PAYMENT_SIGNER');
export const AUTHORIZATION_STATE_READER = Symbol('AUTHORIZATION_STATE_READER');

export type PaidServiceClient = {
  get(url: string, headers?: Record<string, string>): Promise<GuardedResponse>;
};
export type PaymentSigner = {
  sign(required: PaymentRequired): Promise<{
    header: string;
    payerAddress: string;
    nonce: string;
    validBefore: Date;
  }>;
};
export type AuthorizationStateReader = {
  read(
    payer: string,
    nonce: string,
  ): Promise<{ used: boolean; blockTime: Date }>;
};
