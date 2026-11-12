import { ApiProperty } from '@nestjs/swagger';
import type { PaidServiceRecord, ProviderRecord } from '../domain/provider';
import {
  ProviderStatuses,
  ServiceStatuses,
  type ProviderStatus,
  type ServiceStatus,
} from '../domain/provider-status';

export class ProviderResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  workspaceId!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ enum: Object.values(ProviderStatuses) })
  status!: ProviderStatus;

  @ApiProperty()
  verified!: boolean;

  @ApiProperty()
  createdAt!: string;

  @ApiProperty()
  updatedAt!: string;
}

export class PaidServiceResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  workspaceId!: string;

  @ApiProperty()
  providerId!: string;

  @ApiProperty()
  externalKey!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  payTo!: string;

  @ApiProperty()
  network!: string;

  @ApiProperty({ nullable: true, type: String })
  category!: string | null;

  @ApiProperty({ enum: Object.values(ServiceStatuses) })
  status!: ServiceStatus;

  @ApiProperty()
  createdAt!: string;

  @ApiProperty()
  updatedAt!: string;
}

export function toProviderResponse(row: ProviderRecord): ProviderResponseDto {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    name: row.name,
    status: row.status,
    verified: row.verified,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toPaidServiceResponse(
  row: PaidServiceRecord,
): PaidServiceResponseDto {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    providerId: row.providerId,
    externalKey: row.externalKey,
    name: row.name,
    payTo: row.payTo,
    network: row.network,
    category: row.category,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
