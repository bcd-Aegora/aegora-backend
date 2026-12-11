import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import type { ReasonCode } from '../../policies/domain/reason-codes';
import type { ApprovalRecord } from '../domain/approval';
import type { ApprovalStatus } from '../domain/approval-status';
import type {
  ApprovalRepository,
  CreateApprovalInput,
  DecideApprovalInput,
} from '../ports/approval.repository';

@Injectable()
export class PrismaApprovalRepository implements ApprovalRepository {
  constructor(private readonly prisma: PrismaService) {}

  async create(input: CreateApprovalInput): Promise<ApprovalRecord> {
    const row = await this.prisma.approvalRequest.create({
      data: {
        id: input.id,
        workspaceId: input.workspaceId,
        agentId: input.agentId,
        paymentRequestId: input.paymentRequestId,
        policyDecisionId: input.policyDecisionId,
        amountBaseUnits: input.amountBaseUnits,
        asset: input.asset,
        network: input.network,
        providerId: input.providerId,
        category: input.category,
        reasonCodes: input.reasonCodes,
        policyVersion: input.policyVersion,
        policyHash: input.policyHash,
        expiresAt: input.expiresAt,
      },
    });
    return toRecord(row);
  }

  async findById(id: string): Promise<ApprovalRecord | null> {
    const row = await this.prisma.approvalRequest.findUnique({ where: { id } });
    return row ? toRecord(row) : null;
  }

  async listByWorkspace(
    workspaceId: string,
    status?: ApprovalStatus,
  ): Promise<ApprovalRecord[]> {
    const rows = await this.prisma.approvalRequest.findMany({
      where: {
        workspaceId,
        ...(status ? { status } : {}),
      },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map(toRecord);
  }

  async decide(input: DecideApprovalInput): Promise<ApprovalRecord | null> {
    try {
      const row = await this.prisma.approvalRequest.update({
        where: { id: input.id },
        data: {
          status: input.status,
          decidedBySubject: input.decidedBySubject,
          decidedAt: input.decidedAt,
          decisionNote: input.decisionNote,
        },
      });
      return toRecord(row);
    } catch {
      return null;
    }
  }

  async listSignatures(approvalId: string): Promise<
    Array<{
      approvalId: string;
      signerAddress: string;
      signature: string;
      createdAt: Date;
    }>
  > {
    return this.prisma.approvalSignature.findMany({
      where: { approvalId },
      orderBy: { signerAddress: 'asc' },
      select: {
        approvalId: true,
        signerAddress: true,
        signature: true,
        createdAt: true,
      },
    });
  }

  async addSignature(input: {
    approvalId: string;
    signerAddress: string;
    signature: string;
  }): Promise<{
    approvalId: string;
    signerAddress: string;
    signature: string;
    createdAt: Date;
  }> {
    try {
      return await this.prisma.approvalSignature.create({ data: input });
    } catch (error) {
      const existing = await this.prisma.approvalSignature.findUnique({
        where: {
          approvalId_signerAddress: {
            approvalId: input.approvalId,
            signerAddress: input.signerAddress,
          },
        },
      });
      if (existing) {
        return existing;
      }
      throw error;
    }
  }
}

function toRecord(row: {
  id: string;
  workspaceId: string;
  agentId: string;
  paymentRequestId: string;
  policyDecisionId: string;
  amountBaseUnits: string;
  asset: string;
  network: string;
  providerId: string;
  category: string | null;
  reasonCodes: string[];
  policyVersion: number;
  policyHash: string;
  status: ApprovalStatus;
  expiresAt: Date;
  decidedBySubject: string | null;
  decidedAt: Date | null;
  decisionNote: string | null;
  createdAt: Date;
}): ApprovalRecord {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    agentId: row.agentId,
    paymentRequestId: row.paymentRequestId,
    policyDecisionId: row.policyDecisionId,
    amountBaseUnits: row.amountBaseUnits,
    asset: row.asset,
    network: row.network,
    providerId: row.providerId,
    category: row.category,
    reasonCodes: row.reasonCodes as ReasonCode[],
    policyVersion: row.policyVersion,
    policyHash: row.policyHash,
    status: row.status,
    expiresAt: row.expiresAt,
    decidedBySubject: row.decidedBySubject,
    decidedAt: row.decidedAt,
    decisionNote: row.decisionNote,
    createdAt: row.createdAt,
  };
}
