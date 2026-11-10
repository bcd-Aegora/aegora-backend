export const ApprovalStatuses = {
  PENDING: 'PENDING',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
  EXPIRED: 'EXPIRED',
} as const;

export type ApprovalStatus =
  (typeof ApprovalStatuses)[keyof typeof ApprovalStatuses];
