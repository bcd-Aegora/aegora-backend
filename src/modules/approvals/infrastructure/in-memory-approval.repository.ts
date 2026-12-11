import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { ApprovalRecord } from '../domain/approval';
import { ApprovalStatuses } from '../domain/approval-status';
import type {
  ApprovalRepository,
  ApprovalSignatureRecord,
  CreateApprovalInput,
  DecideApprovalInput,
} from '../ports/approval.repository';
import type { ApprovalStatus } from '../domain/approval-status';

@Injectable()
export class InMemoryApprovalRepository implements ApprovalRepository {
  private readonly approvals = new Map<string, ApprovalRecord>();
  readonly signatures = new Map<string, ApprovalSignatureRecord[]>();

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
      authorizationExpiresAt: null,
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

  async setAuthorizationExpiresAt(
    id: string,
    expiresAt: Date,
  ): Promise<boolean> {
    const row = this.approvals.get(id);
    if (!row || row.status !== ApprovalStatuses.PENDING) {
      return false;
    }
    row.authorizationExpiresAt = expiresAt;
    return true;
  }

  async listSignatures(approvalId: string): Promise<ApprovalSignatureRecord[]> {
    return (this.signatures.get(approvalId) ?? []).map((s) => ({ ...s }));
  }

  async decide(input: DecideApprovalInput): Promise<ApprovalRecord | null> {
    const row = this.approvals.get(input.id);
    if (!row || row.status !== ApprovalStatuses.PENDING) {
      return null;
    }
    if (
      input.signedAuthorizationExpiresAt &&
      row.authorizationExpiresAt?.getTime() !==
        input.signedAuthorizationExpiresAt.getTime()
    ) {
      return null;
    }
    row.status = input.status;
    row.decidedBySubject = input.decidedBySubject;
    row.decidedAt = input.decidedAt;
    row.decisionNote = input.decisionNote;
    if (input.signature) {
      const list = this.signatures.get(input.id) ?? [];
      list.push({
        ...input.signature,
        approvalId: input.id,
        createdAt: input.decidedAt,
      });
      this.signatures.set(input.id, list);
    }
    return clone(row);
  }
}

function clone(row: ApprovalRecord): ApprovalRecord {
  return {
    ...row,
    reasonCodes: [...row.reasonCodes],
  };
}
