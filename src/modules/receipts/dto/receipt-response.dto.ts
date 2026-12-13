import { ApiProperty } from '@nestjs/swagger';
import { Decisions, type Decision } from '../../policies/domain/decision';
import {
  ReceiptAnchorStatuses,
  type ReceiptAnchorStatus,
} from '../domain/receipt-anchor-status';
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

  @ApiProperty({
    enum: Object.values(ReceiptAnchorStatuses),
    description:
      'UNANCHORED until/unless an evidence anchor mode records a mark or chain tx.',
  })
  anchorStatus!: ReceiptAnchorStatus;

  @ApiProperty({
    nullable: true,
    type: String,
    description:
      'inprocess:<hash> for local mode, or on-chain tx hash for rpc — never invented when rpc is unavailable.',
  })
  anchorReference!: string | null;

  @ApiProperty({ nullable: true, type: String })
  anchorDetail!: string | null;

  @ApiProperty({ nullable: true, type: String })
  anchoredAt!: string | null;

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
    anchorStatus: row.anchorStatus,
    anchorReference: row.anchorReference,
    anchorDetail: row.anchorDetail,
    anchoredAt: row.anchoredAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

export class ReceiptBatchResponseDto {
  @ApiProperty({
    enum: [...Object.values(ReceiptAnchorStatuses), 'NOTHING_PENDING'],
  })
  status!: ReceiptAnchorStatus | 'NOTHING_PENDING';

  @ApiProperty({ description: 'Receipts in this batch' })
  count!: number;

  @ApiProperty({ nullable: true, type: String })
  merkleRoot!: string | null;

  @ApiProperty({ nullable: true, type: String })
  reference!: string | null;

  @ApiProperty({ nullable: true, type: String })
  detail!: string | null;
}

export class ReceiptProofResponseDto {
  @ApiProperty()
  paymentRequestId!: string;

  @ApiProperty()
  receiptHash!: string;

  @ApiProperty()
  merkleRoot!: string;

  @ApiProperty({ type: [String] })
  proof!: string[];

  @ApiProperty()
  leafCount!: number;

  @ApiProperty({ nullable: true, type: String })
  reference!: string | null;

  @ApiProperty({
    nullable: true,
    type: Boolean,
    description:
      'Result of verifyReceiptProof on the EvidenceRegistry. Null if the chain could not be read.',
  })
  verifiedOnChain!: boolean | null;
}
