import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import type { WorkspaceApproverSet } from '../domain/approver-set';
import type { WorkspaceApproverRepository } from '../ports/workspace-approver.repository';

@Injectable()
export class PrismaWorkspaceApproverRepository implements WorkspaceApproverRepository {
  constructor(private readonly prisma: PrismaService) {}

  async getApproverSet(workspaceId: string): Promise<WorkspaceApproverSet> {
    const [rows, setting] = await Promise.all([
      this.prisma.workspaceApprover.findMany({
        where: { workspaceId, active: true },
        select: { address: true },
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
      approvers: rows.map((row) => row.address),
    };
  }

  async replaceApproverSet(input: {
    workspaceId: string;
    actorSubject: string;
    approvers: string[];
    threshold: number;
  }): Promise<WorkspaceApproverSet> {
    const { workspaceId, actorSubject, approvers, threshold } = input;
    await this.prisma.$transaction(async (tx) => {
      // Upserting the settings row first takes its row lock, so two concurrent
      // replacements for the same workspace run one after the other.
      await tx.workspaceApprovalSetting.upsert({
        where: { workspaceId },
        create: { workspaceId, threshold },
        update: { threshold },
      });
      await tx.workspaceApprover.updateMany({
        where: { workspaceId, active: true, address: { notIn: approvers } },
        data: { active: false },
      });
      for (const address of approvers) {
        await tx.workspaceApprover.upsert({
          where: { workspaceId_address: { workspaceId, address } },
          create: { workspaceId, address, active: true },
          update: { active: true },
        });
      }
      // Every replacement is audited, including no-op ones, in the same transaction as the write.
      await tx.workspaceApproverChange.create({
        data: { workspaceId, actorSubject, approvers, threshold },
      });
    });
    return this.getApproverSet(workspaceId);
  }
}
