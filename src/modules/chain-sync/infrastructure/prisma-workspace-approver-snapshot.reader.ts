import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import type {
  WorkspaceApproverSnapshot,
  WorkspaceApproverSnapshotReader,
} from '../ports/workspace-approver-snapshot.reader';

@Injectable()
export class PrismaWorkspaceApproverSnapshotReader
  implements WorkspaceApproverSnapshotReader
{
  constructor(private readonly prisma: PrismaService) {}

  async getSnapshot(workspaceId: string): Promise<WorkspaceApproverSnapshot> {
    const [rows, setting] = await Promise.all([
      this.prisma.workspaceApprover.findMany({
        where: { workspaceId },
        select: { address: true, active: true },
        orderBy: { address: 'asc' },
      }),
      this.prisma.workspaceApprovalSetting.findUnique({
        where: { workspaceId },
        select: { threshold: true },
      }),
    ]);
    return {
      workspaceId,
      threshold: setting?.threshold ?? null,
      approvers: rows,
    };
  }
}
