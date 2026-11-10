import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PolicyStatuses, type PolicyRecord } from '../domain/policy';
import type {
  CreatePolicyVersionInput,
  PolicyRepository,
} from '../ports/policy.repository';

@Injectable()
export class InMemoryPolicyRepository implements PolicyRepository {
  private readonly policies = new Map<string, PolicyRecord>();

  clear(): void {
    this.policies.clear();
  }

  async createVersion(input: CreatePolicyVersionInput): Promise<PolicyRecord> {
    const existing = [...this.policies.values()].filter(
      (policy) => policy.agentId === input.agentId,
    );
    const previousActive = existing.find(
      (policy) => policy.status === PolicyStatuses.ACTIVE,
    );
    const nextVersion =
      existing.reduce((max, policy) => Math.max(max, policy.version), 0) + 1;

    if (previousActive) {
      previousActive.status = PolicyStatuses.SUPERSEDED;
    }

    const created: PolicyRecord = {
      id: randomUUID(),
      agentId: input.agentId,
      workspaceId: input.workspaceId,
      version: nextVersion,
      status: PolicyStatuses.ACTIVE,
      rules: input.rules,
      policyHash: input.policyHash,
      supersedesPolicyId: previousActive?.id ?? null,
      activeFrom: input.activeFrom,
      expiresAt: input.expiresAt,
      createdBySubject: input.createdBySubject,
      createdAt: new Date(),
    };
    this.policies.set(created.id, created);
    return clone(created);
  }

  async listByAgent(agentId: string): Promise<PolicyRecord[]> {
    return [...this.policies.values()]
      .filter((policy) => policy.agentId === agentId)
      .sort((a, b) => b.version - a.version)
      .map(clone);
  }

  async findById(id: string): Promise<PolicyRecord | null> {
    const policy = this.policies.get(id);
    return policy ? clone(policy) : null;
  }

  async findActiveByAgent(agentId: string): Promise<PolicyRecord | null> {
    const policy = [...this.policies.values()].find(
      (row) => row.agentId === agentId && row.status === PolicyStatuses.ACTIVE,
    );
    return policy ? clone(policy) : null;
  }
}

function clone(policy: PolicyRecord): PolicyRecord {
  return {
    ...policy,
    rules: {
      ...policy.rules,
      allowedAssets: [...policy.rules.allowedAssets],
      allowedNetworks: [...policy.rules.allowedNetworks],
      providerAllowlist: [...policy.rules.providerAllowlist],
      providerDenylist: [...policy.rules.providerDenylist],
      allowedCategories: [...policy.rules.allowedCategories],
    },
  };
}
