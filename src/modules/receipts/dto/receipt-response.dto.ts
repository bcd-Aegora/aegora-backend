import { ApiProperty } from '@nestjs/swagger';
import { Decisions, type Decision } from '../../policies/domain/decision';
import type { ReceiptRecord } from '../domain/receipt';

export class ReceiptResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  workspaceId!: string;

  @ApiProperty()
  agentId!: string;

  @ApiProperty()
  paymentRequestId!: string;

  @ApiProperty()
  transactionId!: string;

  @ApiProperty({
    description:
      'SHA-256 hex of canonical off-chain evidence. Not an on-chain anchor by itself.',
  })
  receiptHash!: string;

  @ApiProperty()
  requestFingerprint!: string;

  @ApiProperty()
  policyVersion!: number;

  @ApiProperty()
  policyHash!: string;

  @ApiProperty({ enum: Object.values(Decisions) })
  decision!: Decision;

  @ApiProperty({ type: [String] })
  reasonCodes!: string[];

  @ApiProperty({ nullable: true, type: String })
  approvalId!: string | null;

  @ApiProperty({ nullable: true, type: String })
  settlementReference!: string | null;

  @ApiProperty()
  amountBaseUnits!: string;

  @ApiProperty()
  asset!: string;

  @ApiProperty()
  network!: string;

  @ApiProperty()
  providerId!: string;

  @ApiProperty({ nullable: true, type: String })
  correlationId!: string | null;

  @ApiProperty()
  createdAt!: string;
}

export function toReceiptResponse(row: ReceiptRecord): ReceiptResponseDto {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    agentId: row.agentId,
    paymentRequestId: row.paymentRequestId,
    transactionId: row.transactionId,
    receiptHash: row.receiptHash,
    requestFingerprint: row.requestFingerprint,
    policyVersion: row.policyVersion,
    policyHash: row.policyHash,
    decision: row.decision,
    reasonCodes: [...row.reasonCodes],
    approvalId: row.approvalId,
    settlementReference: row.settlementReference,
    amountBaseUnits: row.amountBaseUnits,
    asset: row.asset,
    network: row.network,
    providerId: row.providerId,
    correlationId: row.correlationId,
    createdAt: row.createdAt.toISOString(),
  };
}
