import { ApiProperty } from '@nestjs/swagger';
import {
  ServiceAuditActions,
  type ServiceAuditAction,
  type ServiceAuditChanges,
  type ServiceAuditEventRecord,
} from '../domain/service-audit';

export class ServiceHistoryEventDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: Object.values(ServiceAuditActions) })
  action!: ServiceAuditAction;

  @ApiProperty({ description: 'Subject of the user who made the change.' })
  actorSubject!: string;

  @ApiProperty({
    nullable: true,
    type: 'object',
    additionalProperties: true,
    description:
      'REGISTERED: { name, category }. UPDATED: { name?: {from,to}, category?: {from,to} }. PAUSED and RESUMED: null.',
  })
  changes!: ServiceAuditChanges | null;

  @ApiProperty()
  createdAt!: string;
}

export class ServiceHistoryResponseDto {
  @ApiProperty({ type: ServiceHistoryEventDto, isArray: true })
  events!: ServiceHistoryEventDto[];
}

export function toServiceHistoryResponse(
  events: ServiceAuditEventRecord[],
): ServiceHistoryResponseDto {
  return {
    events: events.map((event) => ({
      id: event.id,
      action: event.action,
      actorSubject: event.actorSubject,
      changes: event.changes,
      createdAt: event.createdAt.toISOString(),
    })),
  };
}
