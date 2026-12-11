import { getAddress, ZeroAddress } from 'ethers';

/**
 * Upper bound on REVIEW approvers per workspace. Matches `AegoraPaymentManager.MAX_APPROVERS`
 * (the signature array a settlement can carry), so the set can never exceed what a payment accepts.
 */
export const MAX_WORKSPACE_APPROVERS = 16;

export type WorkspaceApproverSet = {
  workspaceId: string;
  /** `null` until a threshold has been set. */
  threshold: number | null;
  /** Active approvers only, EIP-55 checksummed, sorted ascending. */
  approvers: string[];
};

export class ApproverSetInvalidError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ApproverSetInvalidError';
  }
}

export type ApproverSetCommand = {
  approvers: readonly string[];
  threshold: number;
};

export type ValidApproverSet = {
  approvers: string[];
  threshold: number;
};

/**
 * Normalises and checks a desired approver set before anything is stored or sent on-chain.
 *
 * - Addresses are checksummed, so the database unique key and the on-chain identity agree.
 * - Duplicates are rejected instead of silently merged: the admin must state the set they mean.
 * - The threshold must be reachable: 1 <= threshold <= number of approvers.
 */
export function validateApproverSet(
  command: ApproverSetCommand,
): ValidApproverSet {
  const { approvers, threshold } = command;
  if (approvers.length < 1) {
    throw new ApproverSetInvalidError('at least one approver is required');
  }
  if (approvers.length > MAX_WORKSPACE_APPROVERS) {
    throw new ApproverSetInvalidError(
      `at most ${MAX_WORKSPACE_APPROVERS} approvers are allowed`,
    );
  }

  const normalised: string[] = [];
  for (const raw of approvers) {
    const address = toChecksummedAddress(raw);
    if (address === ZeroAddress) {
      throw new ApproverSetInvalidError('approver cannot be the zero address');
    }
    if (normalised.includes(address)) {
      throw new ApproverSetInvalidError(`duplicate approver: ${address}`);
    }
    normalised.push(address);
  }

  if (
    !Number.isInteger(threshold) ||
    threshold < 1 ||
    threshold > normalised.length
  ) {
    throw new ApproverSetInvalidError(
      `threshold must be an integer from 1 to ${normalised.length}`,
    );
  }

  return { approvers: normalised.sort(), threshold };
}

function toChecksummedAddress(raw: string): string {
  try {
    return getAddress(raw.trim());
  } catch {
    throw new ApproverSetInvalidError(`invalid approver address: ${raw}`);
  }
}
