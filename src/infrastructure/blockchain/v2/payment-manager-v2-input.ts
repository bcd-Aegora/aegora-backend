import {
  toApprovalRefBytes32,
  toUnixSeconds,
} from '../payment-manager-encoding';
import type {
  PaymentApprovalSignature,
  PaymentManagerV2AuthorizeInput,
} from './payment-manager-v2.adapter';

/** The business values of one authorization, as the application holds them. */
export type PaymentManagerV2InputSource = {
  paymentId: string;
  workspaceId?: string | null;
  agentId: string;
  providerId: string;
  payTo: string;
  assetAddress: string;
  amountBaseUnits: string;
  policyHash: string;
  policyVersion: number;
  requestFingerprint?: string | null;
  approvalRef: string | null;
  expiresAt: Date;
  requiresApproval?: boolean;
  approvals?: readonly PaymentApprovalSignature[];
};

/**
 * The V2 contract input for an authorization. Approver signatures must cover the message built
 * from exactly this input (see `paymentApprovalMessageFor`), so settlement and approval signing
 * both use this function rather than their own mapping.
 */
export function toPaymentManagerV2Input(
  input: PaymentManagerV2InputSource,
): PaymentManagerV2AuthorizeInput {
  return {
    paymentId: input.paymentId,
    workspaceId: requireText(input.workspaceId, 'workspaceId'),
    agentId: input.agentId,
    providerId: input.providerId,
    payTo: input.payTo,
    asset: input.assetAddress,
    amountBaseUnits: BigInt(input.amountBaseUnits),
    policyHash: input.policyHash,
    policyVersion: BigInt(input.policyVersion),
    requestFingerprint: requireText(
      input.requestFingerprint,
      'requestFingerprint',
    ),
    approvalRef: toApprovalRefBytes32(input.approvalRef),
    expiresAt: toUnixSeconds(input.expiresAt),
    // Fail closed: an omitted value means approver signatures are required.
    requiresApproval: input.requiresApproval ?? true,
    approvals: input.approvals ?? [],
  };
}

function requireText(value: string | null | undefined, field: string): string {
  const trimmed = value?.trim();
  if (!trimmed) {
    throw new Error(`${field} is required for rpc-v2`);
  }
  return trimmed;
}
