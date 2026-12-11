import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import type { ReasonCode } from '../../policies/domain/reason-codes';
import type { ApprovalRecord } from '../domain/approval';
import {
  ApprovalStatuses,
  type ApprovalStatus,
} from '../domain/approval-status';
import type {
  ApprovalRepository,
  ApprovalSignatureRecord,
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

  async setAuthorizationExpiresAt(
    id: string,
    expiresAt: Date,
  ): Promise<boolean> {
    const { count } = await this.prisma.approvalRequest.updateMany({
      where: { id, status: ApprovalStatuses.PENDING },
      data: { authorizationExpiresAt: expiresAt },
    });
    return count === 1;
  }

  async listSignatures(approvalId: string): Promise<ApprovalSignatureRecord[]> {
    const rows = await this.prisma.approvalSignature.findMany({
      where: { approvalId },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((row) => ({
      approvalId: row.approvalId,
      approverAddress: row.approverAddress,
      signature: row.signature,
      digest: row.digest,
      createdAt: row.createdAt,
    }));
  }

  async decide(input: DecideApprovalInput): Promise<ApprovalRecord | null> {
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        // Compare-and-set: only a PENDING approval, and only against the payload that was signed.
        const { count } = await tx.approvalRequest.updateMany({
          where: {
            id: input.id,
            status: ApprovalStatuses.PENDING,
            ...(input.signedAuthorizationExpiresAt
              ? { authorizationExpiresAt: input.signedAuthorizationExpiresAt }
              : {}),
          },
          data: {
            status: input.status,
            decidedBySubject: input.decidedBySubject,
            decidedAt: input.decidedAt,
            decisionNote: input.decisionNote,
          },
        });
        if (count !== 1) {
          return null;
        }
        const updated = await tx.approvalRequest.findUniqueOrThrow({
          where: { id: input.id },
        });
        if (input.signature) {
          await tx.approvalSignature.create({
            data: {
              approvalId: input.id,
              approverAddress: input.signature.approverAddress,
              signature: input.signature.signature,
              digest: input.signature.digest,
            },
          });
        }
        return updated;
      });
      return row ? toRecord(row) : null;
    } catch {
      return null;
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
  authorizationExpiresAt?: Date | null;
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
    authorizationExpiresAt: row.authorizationExpiresAt ?? null,
    decidedBySubject: row.decidedBySubject,
    decidedAt: row.decidedAt,
    decisionNote: row.decisionNote,
    createdAt: row.createdAt,
  };
}
