import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { ApprovalRecord } from '../domain/approval';
import { ApprovalStatuses } from '../domain/approval-status';
import type {
  ApprovalSignatureRecord,
  ApprovalRepository,
  CreateApprovalInput,
  DecideApprovalInput,
} from '../ports/approval.repository';
import type { ApprovalStatus } from '../domain/approval-status';

@Injectable()
export class InMemoryApprovalRepository implements ApprovalRepository {
  private readonly approvals = new Map<string, ApprovalRecord>();
  private readonly signatures = new Map<string, ApprovalSignatureRecord>();

  clear(): void {
    this.approvals.clear();
    this.signatures.clear();
  }

  async create(input: CreateApprovalInput): Promise<ApprovalRecord> {
    const record: ApprovalRecord = {
      id: input.id ?? randomUUID(),
      workspaceId: input.workspaceId,
      agentId: input.agentId,
      paymentRequestId: input.paymentRequestId,
      policyDecisionId: input.policyDecisionId,
      amountBaseUnits: input.amountBaseUnits,
      asset: input.asset,
      network: input.network,
      providerId: input.providerId,
      category: input.category,
      reasonCodes: [...input.reasonCodes],
      policyVersion: input.policyVersion,
      policyHash: input.policyHash,
      status: ApprovalStatuses.PENDING,
      expiresAt: input.expiresAt,
      decidedBySubject: null,
      decidedAt: null,
      decisionNote: null,
      createdAt: new Date(),
    };
    this.approvals.set(record.id, record);
    return clone(record);
  }

  async findById(id: string): Promise<ApprovalRecord | null> {
    const row = this.approvals.get(id);
    return row ? clone(row) : null;
  }

  async listByWorkspace(
    workspaceId: string,
    status?: ApprovalStatus,
  ): Promise<ApprovalRecord[]> {
    return [...this.approvals.values()]
      .filter(
        (row) =>
          row.workspaceId === workspaceId &&
          (status === undefined || row.status === status),
      )
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map(clone);
  }

  async decide(input: DecideApprovalInput): Promise<ApprovalRecord | null> {
    const row = this.approvals.get(input.id);
    if (!row) {
      return null;
    }
    row.status = input.status;
    row.decidedBySubject = input.decidedBySubject;
    row.decidedAt = input.decidedAt;
    row.decisionNote = input.decisionNote;
    return clone(row);
  }

  async listSignatures(approvalId: string): Promise<ApprovalSignatureRecord[]> {
    return [...this.signatures.values()]
      .filter((entry) => entry.approvalId === approvalId)
      .sort((a, b) => a.signerAddress.localeCompare(b.signerAddress))
      .map((entry) => ({ ...entry }));
  }

  async addSignature(
    input: Omit<ApprovalSignatureRecord, 'createdAt'>,
  ): Promise<ApprovalSignatureRecord> {
    const key = `${input.approvalId}:${input.signerAddress}`;
    const existing = this.signatures.get(key);
    if (existing) {
      return { ...existing };
    }
    const record = { ...input, createdAt: new Date() };
    this.signatures.set(key, record);
    return { ...record };
  }
}

function clone(row: ApprovalRecord): ApprovalRecord {
  return {
    ...row,
    reasonCodes: [...row.reasonCodes],
  };
}
