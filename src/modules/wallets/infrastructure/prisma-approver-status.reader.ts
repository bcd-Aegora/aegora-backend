import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import type {
  ApproverStatus,
  ApproverStatusReader,
} from '../ports/wallet.repository';

@Injectable()
export class PrismaApproverStatusReader implements ApproverStatusReader {
  constructor(private readonly prisma: PrismaService) {}

  async getApproverStatus(input: {
    userSubject: string;
    address: string;
  }): Promise<ApproverStatus> {
    const jobs = await this.prisma.chainSyncJob.findMany({
      where: {
        entityType: 'APPROVER',
        entityId: input.address,
        operation: 'SET_WORKSPACE_APPROVER',
        status: { not: 'SUPERSEDED' },
      },
      orderBy: { createdAt: 'desc' },
      distinct: ['workspaceId'],
      select: { status: true },
    });

    if (jobs.length === 0) {
      return 'none';
    }
    if (jobs.some((j) => j.status === 'FAILED')) {
      return 'failed';
    }
    if (jobs.some((j) => j.status === 'PENDING' || j.status === 'PROCESSING')) {
      return 'pending';
    }
    if (jobs.some((j) => j.status === 'SUCCEEDED')) {
      return 'active';
    }
    return 'none';
  }
}
