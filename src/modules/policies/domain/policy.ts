import type { PolicyRules } from './policy-rules';

export const PolicyStatuses = {
  ACTIVE: 'ACTIVE',
  SUPERSEDED: 'SUPERSEDED',
} as const;

export type PolicyStatus = (typeof PolicyStatuses)[keyof typeof PolicyStatuses];

export type PolicyRecord = {
  id: string;
  agentId: string;
  workspaceId: string;
  version: number;
  status: PolicyStatus;
  rules: PolicyRules;
  policyHash: string;
  supersedesPolicyId: string | null;
  activeFrom: Date | null;
  expiresAt: Date | null;
  createdBySubject: string;
  createdAt: Date;
};
