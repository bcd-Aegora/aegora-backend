import { ApiProperty } from '@nestjs/swagger';
import type { TransactionRecord } from '../domain/transaction';
import {
  TransactionStatuses,
  type TransactionStatus,
} from '../domain/transaction-status';

export class TransactionResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  workspaceId!: string;

  @ApiProperty()
  agentId!: string;

  @ApiProperty()
  paymentRequestId!: string;

  @ApiProperty()
  amountBaseUnits!: string;

  @ApiProperty()
  asset!: string;

  @ApiProperty()
  network!: string;

  @ApiProperty()
  providerId!: string;

  @ApiProperty({ enum: Object.values(TransactionStatuses) })
  status!: TransactionStatus;

  @ApiProperty({ nullable: true, type: String })
  settlementReference!: string | null;

  @ApiProperty({ nullable: true, type: String })
  failureDetail!: string | null;

  @ApiProperty()
  createdBySubject!: string;

  @ApiProperty({ nullable: true, type: String })
  correlationId!: string | null;

  @ApiProperty({ nullable: true, type: String })
  submittedAt!: string | null;

  @ApiProperty({ nullable: true, type: String })
  completedAt!: string | null;

  @ApiProperty()
  createdAt!: string;

  @ApiProperty()
  updatedAt!: string;
}

export function toTransactionResponse(
  row: TransactionRecord,
): TransactionResponseDto {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    agentId: row.agentId,
    paymentRequestId: row.paymentRequestId,
    amountBaseUnits: row.amountBaseUnits,
    asset: row.asset,
    network: row.network,
    providerId: row.providerId,
    status: row.status,
    settlementReference: row.settlementReference,
    failureDetail: row.failureDetail,
    createdBySubject: row.createdBySubject,
    correlationId: row.correlationId,
    submittedAt: row.submittedAt?.toISOString() ?? null,
    completedAt: row.completedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
