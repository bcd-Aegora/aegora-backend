import { Injectable } from '@nestjs/common';
import type {
  WorkspaceApproverSnapshot,
  WorkspaceApproverSnapshotReader,
} from '../ports/workspace-approver-snapshot.reader';

/** Test double: the desired approver state is whatever the test sets. */
@Injectable()
export class InMemoryWorkspaceApproverSnapshotReader
  implements WorkspaceApproverSnapshotReader
{
  private readonly snapshots = new Map<string, WorkspaceApproverSnapshot>();

  set(snapshot: WorkspaceApproverSnapshot): void {
    this.snapshots.set(snapshot.workspaceId, {
      ...snapshot,
      approvers: snapshot.approvers.map((a) => ({ ...a })),
    });
  }

  async getSnapshot(workspaceId: string): Promise<WorkspaceApproverSnapshot> {
    const found = this.snapshots.get(workspaceId);
    return found
      ? { ...found, approvers: found.approvers.map((a) => ({ ...a })) }
      : { workspaceId, threshold: null, approvers: [] };
  }
}
