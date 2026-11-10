import type { PolicyRecord } from '../domain/policy';
import type { PolicyRules } from '../domain/policy-rules';

export const POLICY_REPOSITORY = Symbol('POLICY_REPOSITORY');

export type CreatePolicyVersionInput = {
  agentId: string;
  workspaceId: string;
  rules: PolicyRules;
  policyHash: string;
  createdBySubject: string;
  activeFrom: Date | null;
  expiresAt: Date | null;
};

export type PolicyRepository = {
  createVersion(input: CreatePolicyVersionInput): Promise<PolicyRecord>;
  listByAgent(agentId: string): Promise<PolicyRecord[]>;
  findById(id: string): Promise<PolicyRecord | null>;
  findActiveByAgent(agentId: string): Promise<PolicyRecord | null>;
};
