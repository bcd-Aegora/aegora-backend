import { id, isHexString, ZeroHash } from 'ethers';

/** Map opaque backend ids to Solidity `bytes32` (keccak256 of UTF-8, or passthrough hex). */
export function toBytes32Id(value: string): string {
  const trimmed = value.trim();
  if (isHexString(trimmed, 32)) {
    return trimmed.toLowerCase();
  }
  return id(trimmed);
}

export function toApprovalRefBytes32(approvalRef: string | null): string {
  if (!approvalRef) {
    return ZeroHash;
  }
  return toBytes32Id(approvalRef);
}

export function toUnixSeconds(date: Date): bigint {
  return BigInt(Math.floor(date.getTime() / 1000));
}
