import { Injectable } from '@nestjs/common';
import type { AuditTimelineInput } from '../domain/audit-timeline';
import type { AuditTimelinePort } from '../ports/audit-timeline.port';

@Injectable()
export class InMemoryAuditTimelineAdapter implements AuditTimelinePort {
  private readonly byId = new Map<string, AuditTimelineInput>();

  reset(): void {
    this.byId.clear();
  }

  seed(input: AuditTimelineInput): void {
    this.byId.set(input.paymentRequest.id, input);
  }

  async load(
    workspaceId: string,
    paymentRequestId: string,
  ): Promise<AuditTimelineInput | null> {
    const row = this.byId.get(paymentRequestId);
    if (!row || row.paymentRequest.workspaceId !== workspaceId) {
      return null;
    }
    return structuredClone(row);
  }
}
