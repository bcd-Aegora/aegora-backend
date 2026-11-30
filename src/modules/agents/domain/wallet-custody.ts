export const WalletCustodyKinds = {
  TEST_BOUNDED: 'TEST_BOUNDED',
  SELF_CUSTODY: 'SELF_CUSTODY',
  CUSTODIAL: 'CUSTODIAL',
} as const;

export type WalletCustody =
  (typeof WalletCustodyKinds)[keyof typeof WalletCustodyKinds];

export const WALLET_CUSTODY_VALUES = Object.values(WalletCustodyKinds);
