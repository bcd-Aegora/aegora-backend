import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import type { WorkspaceRoleName } from '../../identity/workspace-permissions';
import type {
  ApproverSnapshotReader,
  MemberApproverState,
} from '../ports/approver-snapshot.reader';

@Injectable()
export class PrismaApproverSnapshotReader implements ApproverSnapshotReader {
  constructor(private readonly prisma: PrismaService) {}

  async getMemberApproverState(
    workspaceId: string,
    userSubject: string,
  ): Promise<MemberApproverState> {
    const [membership, wallet] = await Promise.all([
      this.prisma.workspaceMembership.findUnique({
        where: {
          workspaceId_userSubject: { workspaceId, userSubject },
        },
        select: { role: true },
      }),
      this.prisma.userWallet.findUnique({
        where: { userSubject },
        select: { address: true },
      }),
    ]);

    return {
      role: (membership?.role as WorkspaceRoleName | undefined) ?? null,
      linkedWalletAddress: wallet?.address ?? null,
    };
  }
}
