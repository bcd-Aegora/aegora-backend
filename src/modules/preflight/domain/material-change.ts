/** ≥20% relative amount change vs a related prior request (integer basis points). */
export const MATERIAL_AMOUNT_CHANGE_BPS = 2000n;

export type RelatedPriorRequest = {
  amountBaseUnits: string;
  payToSnapshot: string | null;
  requestFingerprint: string;
};

export type MaterialChangeFlags = {
  materialAmountChange: boolean;
  materialRecipientChange: boolean;
};

/**
 * Compare the current intent to a related prior request (different fingerprint).
 * Amount uses integer bps: abs(new-prior)*10000/prior >= 2000 → material.
 * Recipient: both payTo snapshots present and differ (case-insensitive) → material.
 */
export function materialChangeFlags(input: {
  amountBaseUnits: string;
  payTo: string | null;
  requestFingerprint: string;
  prior: RelatedPriorRequest | null;
}): MaterialChangeFlags {
  if (
    !input.prior ||
    input.prior.requestFingerprint === input.requestFingerprint
  ) {
    return { materialAmountChange: false, materialRecipientChange: false };
  }

  const priorAmount = BigInt(input.prior.amountBaseUnits);
  const nextAmount = BigInt(input.amountBaseUnits);
  let materialAmountChange = false;
  if (priorAmount > 0n) {
    const delta =
      nextAmount > priorAmount
        ? nextAmount - priorAmount
        : priorAmount - nextAmount;
    materialAmountChange =
      (delta * 10_000n) / priorAmount >= MATERIAL_AMOUNT_CHANGE_BPS;
  } else if (nextAmount > 0n) {
    materialAmountChange = true;
  }

  const priorPayTo = input.prior.payToSnapshot?.trim().toLowerCase() ?? '';
  const nextPayTo = input.payTo?.trim().toLowerCase() ?? '';
  const materialRecipientChange =
    priorPayTo.length > 0 && nextPayTo.length > 0 && priorPayTo !== nextPayTo;

  return { materialAmountChange, materialRecipientChange };
}

export function dayAgo(now: Date): Date {
  return new Date(now.getTime() - 24 * 60 * 60 * 1000);
}
