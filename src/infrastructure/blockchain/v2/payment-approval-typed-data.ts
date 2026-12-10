import { ethers, type TypedDataDomain, type TypedDataField } from 'ethers';

/**
 * EIP-712 `PaymentApproval` as signed by workspace approvers. The type string is locked by
 * spec §4.3 and must match `AegoraPaymentManager.PAYMENT_APPROVAL_TYPEHASH` byte for byte.
 * `approvalRef`, `requiresApproval` and `chainId` are not in the struct: the domain carries the chain.
 */
export const PAYMENT_APPROVAL_TYPE_STRING =
  'PaymentApproval(bytes32 paymentId,bytes32 workspaceId,bytes32 agentId,bytes32 providerId,address payTo,address asset,uint256 amountBaseUnits,bytes32 policyHash,uint64 policyVersion,bytes32 requestFingerprint,address hook,bytes32 hookDataHash,uint64 expiresAt)';

export const PAYMENT_APPROVAL_TYPES: Record<string, TypedDataField[]> = {
  PaymentApproval: [
    { name: 'paymentId', type: 'bytes32' },
    { name: 'workspaceId', type: 'bytes32' },
    { name: 'agentId', type: 'bytes32' },
    { name: 'providerId', type: 'bytes32' },
    { name: 'payTo', type: 'address' },
    { name: 'asset', type: 'address' },
    { name: 'amountBaseUnits', type: 'uint256' },
    { name: 'policyHash', type: 'bytes32' },
    { name: 'policyVersion', type: 'uint64' },
    { name: 'requestFingerprint', type: 'bytes32' },
    { name: 'hook', type: 'address' },
    { name: 'hookDataHash', type: 'bytes32' },
    { name: 'expiresAt', type: 'uint64' },
  ],
};

export type PaymentApprovalMessage = {
  paymentId: string;
  workspaceId: string;
  agentId: string;
  providerId: string;
  payTo: string;
  asset: string;
  amountBaseUnits: bigint;
  policyHash: string;
  policyVersion: bigint;
  requestFingerprint: string;
  hook: string;
  hookDataHash: string;
  expiresAt: bigint;
};

/** Domain of `AegoraPaymentManager`: `EIP712("AegoraPaymentManager", "2")` on its own address. */
export function paymentApprovalDomain(
  chainId: number | bigint,
  paymentManagerAddress: string,
): TypedDataDomain {
  return {
    name: 'AegoraPaymentManager',
    version: '2',
    chainId,
    verifyingContract: ethers.getAddress(paymentManagerAddress),
  };
}

/** The digest approvers sign. It must equal `hashPaymentApproval(p)` on chain. */
export function paymentApprovalDigest(
  domain: TypedDataDomain,
  message: PaymentApprovalMessage,
): string {
  return ethers.TypedDataEncoder.hash(domain, PAYMENT_APPROVAL_TYPES, message);
}
