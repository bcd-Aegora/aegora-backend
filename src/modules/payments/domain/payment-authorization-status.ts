export const PaymentAuthorizationStatuses = {
  AUTHORIZED: 'AUTHORIZED',
  CONSUMED: 'CONSUMED',
  EXPIRED: 'EXPIRED',
  REVOKED: 'REVOKED',
} as const;

export type PaymentAuthorizationStatus =
  (typeof PaymentAuthorizationStatuses)[keyof typeof PaymentAuthorizationStatuses];
