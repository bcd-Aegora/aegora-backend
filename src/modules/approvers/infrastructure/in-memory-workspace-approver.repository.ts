import type { WorkspaceApproverSet } from '../domain/approver-set';
import type { WorkspaceApproverRepository } from '../ports/workspace-approver.repository';

/** Test double with the same semantics as the Prisma repository (deactivate, never delete). */
export class InMemoryWorkspaceApproverRepository
  implements WorkspaceApproverRepository
{
  /** workspaceId -> address -> active */
  private readonly rows = new Map<string, Map<string, boolean>>();
  private readonly thresholds = new Map<string, number>();

  async getApproverSet(workspaceId: string): Promise<WorkspaceApproverSet> {
    const active = [...(this.rows.get(workspaceId) ?? new Map()).entries()]
      .filter(([, isActive]) => isActive)
      .map(([address]) => address)
      .sort();
    return {
      workspaceId,
      threshold: this.thresholds.get(workspaceId) ?? null,
      approvers: active,
    };
  }

  async replaceApproverSet(input: {
    workspaceId: string;
    approvers: string[];
    threshold: number;
  }): Promise<WorkspaceApproverSet> {
    const { workspaceId, approvers, threshold } = input;
    const rows = this.rows.get(workspaceId) ?? new Map<string, boolean>();
    for (const address of rows.keys()) {
      if (!approvers.includes(address)) {
        rows.set(address, false);
      }
    }
    for (const address of approvers) {
      rows.set(address, true);
    }
    this.rows.set(workspaceId, rows);
    this.thresholds.set(workspaceId, threshold);
    return this.getApproverSet(workspaceId);
  }

  /** Every row, including deactivated ones (what the chain-sync snapshot sees). */
  allRows(workspaceId: string): { address: string; active: boolean }[] {
    return [...(this.rows.get(workspaceId) ?? new Map()).entries()].map(
      ([address, active]) => ({ address, active }),
    );
  }
}
