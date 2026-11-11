export type PolicyRules = {
  dailyBudgetBaseUnits: string;
  monthlyBudgetBaseUnits: string | null;
  perTransactionMaxBaseUnits: string;
  approvalThresholdBaseUnits: string;
  allowedAssets: string[];
  allowedNetworks: string[];
  providerAllowlist: string[];
  providerDenylist: string[];
  allowedCategories: string[];
  velocityLimitPerHour: number | null;
  activeFrom: string | null;
  expiresAt: string | null;
};

export function normalizePolicyRules(input: PolicyRules): PolicyRules {
  return {
    dailyBudgetBaseUnits: requireNonNegativeIntString(
      input.dailyBudgetBaseUnits,
      'dailyBudgetBaseUnits',
    ),
    monthlyBudgetBaseUnits:
      input.monthlyBudgetBaseUnits === null ||
      input.monthlyBudgetBaseUnits === undefined
        ? null
        : requireNonNegativeIntString(
            input.monthlyBudgetBaseUnits,
            'monthlyBudgetBaseUnits',
          ),
    perTransactionMaxBaseUnits: requireNonNegativeIntString(
      input.perTransactionMaxBaseUnits,
      'perTransactionMaxBaseUnits',
    ),
    approvalThresholdBaseUnits: requireNonNegativeIntString(
      input.approvalThresholdBaseUnits,
      'approvalThresholdBaseUnits',
    ),
    allowedAssets: normalizeStringList(input.allowedAssets, 'allowedAssets'),
    allowedNetworks: normalizeStringList(
      input.allowedNetworks,
      'allowedNetworks',
    ),
    providerAllowlist: normalizeStringList(
      input.providerAllowlist ?? [],
      'providerAllowlist',
      false,
    ),
    providerDenylist: normalizeStringList(
      input.providerDenylist ?? [],
      'providerDenylist',
      false,
    ),
    allowedCategories: normalizeStringList(
      input.allowedCategories ?? [],
      'allowedCategories',
      false,
    ),
    velocityLimitPerHour:
      input.velocityLimitPerHour === null ||
      input.velocityLimitPerHour === undefined
        ? null
        : requirePositiveInt(
            input.velocityLimitPerHour,
            'velocityLimitPerHour',
          ),
    activeFrom: normalizeOptionalIso(input.activeFrom, 'activeFrom'),
    expiresAt: normalizeOptionalIso(input.expiresAt, 'expiresAt'),
  };
}

function requireNonNegativeIntString(value: string, field: string): string {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) {
    throw new Error(`${field} must be a non-negative integer string`);
  }
  return value;
}

function requirePositiveInt(value: number, field: string): number {
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`${field} must be a positive integer`);
  }
  return value;
}

function normalizeStringList(
  values: string[],
  field: string,
  requireNonEmpty = true,
): string[] {
  if (!Array.isArray(values)) {
    throw new Error(`${field} must be an array of strings`);
  }
  const normalized = values.map((value) => {
    if (typeof value !== 'string' || value.trim().length === 0) {
      throw new Error(`${field} entries must be non-empty strings`);
    }
    return value.trim();
  });
  const unique = [...new Set(normalized)].sort((a, b) => a.localeCompare(b));
  if (requireNonEmpty && unique.length === 0) {
    throw new Error(`${field} must contain at least one value`);
  }
  return unique;
}

function normalizeOptionalIso(
  value: string | null | undefined,
  field: string,
): string | null {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`${field} must be a valid ISO timestamp`);
  }
  return date.toISOString();
}
