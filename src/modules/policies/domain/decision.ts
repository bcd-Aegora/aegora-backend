export const Decisions = {
  ALLOW: 'ALLOW',
  REVIEW: 'REVIEW',
  BLOCK: 'BLOCK',
} as const;

export type Decision = (typeof Decisions)[keyof typeof Decisions];
