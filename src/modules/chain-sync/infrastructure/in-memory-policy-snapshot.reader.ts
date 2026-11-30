import { Injectable } from '@nestjs/common';
import type {
  PolicySnapshot,
  PolicySnapshotReader,
} from '../ports/policy-snapshot.reader';

@Injectable()
export class InMemoryPolicySnapshotReader implements PolicySnapshotReader {
  private readonly byId = new Map<string, PolicySnapshot>();

  set(snapshot: PolicySnapshot): void {
    this.byId.set(snapshot.id, snapshot);
  }

  async getById(policyId: string): Promise<PolicySnapshot | null> {
    return this.byId.get(policyId) ?? null;
  }

  async getActiveForAgent(agentId: string): Promise<PolicySnapshot | null> {
    let best: PolicySnapshot | null = null;
    for (const row of this.byId.values()) {
      if (row.agentId !== agentId) continue;
      if (!best || row.version > best.version) best = row;
    }
    return best;
  }
}
