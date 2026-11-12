export const ReceiptAnchorStatuses = {
  UNANCHORED: 'UNANCHORED',
  ANCHORED: 'ANCHORED',
  FAILED: 'FAILED',
} as const;

export type ReceiptAnchorStatus =
  (typeof ReceiptAnchorStatuses)[keyof typeof ReceiptAnchorStatuses];
