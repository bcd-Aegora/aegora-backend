import type { AuditTimelineInput } from '../domain/audit-timeline';

export const AUDIT_TIMELINE_PORT = Symbol('AUDIT_TIMELINE_PORT');

export type AuditTimelinePort = {
  load(
    workspaceId: string,
    paymentRequestId: string,
  ): Promise<AuditTimelineInput | null>;
};
