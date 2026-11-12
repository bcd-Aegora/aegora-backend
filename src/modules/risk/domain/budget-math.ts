/** Integer base-unit helpers for budget reservation (no floating point). */

export function parseBaseUnits(value: string, field: string): bigint {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new Error(`Invalid ${field}: ${value}`);
  }
  return BigInt(trimmed);
}

export function sumBaseUnitStrings(values: readonly string[]): string {
  let total = 0n;
  for (const value of values) {
    total += parseBaseUnits(value, 'amountBaseUnits');
  }
  return total.toString();
}

export function wouldExceedBudget(input: {
  spentAndReservedBaseUnits: string;
  amountBaseUnits: string;
  budgetBaseUnits: string;
  field?: string;
}): boolean {
  const spent = parseBaseUnits(
    input.spentAndReservedBaseUnits,
    'spentAndReservedBaseUnits',
  );
  const amount = parseBaseUnits(input.amountBaseUnits, 'amountBaseUnits');
  const budget = parseBaseUnits(
    input.budgetBaseUnits,
    input.field ?? 'budgetBaseUnits',
  );
  return spent + amount > budget;
}

/** @deprecated Prefer {@link wouldExceedBudget} */
export function wouldExceedDailyBudget(input: {
  spentAndReservedBaseUnits: string;
  amountBaseUnits: string;
  dailyBudgetBaseUnits: string;
}): boolean {
  return wouldExceedBudget({
    spentAndReservedBaseUnits: input.spentAndReservedBaseUnits,
    amountBaseUnits: input.amountBaseUnits,
    budgetBaseUnits: input.dailyBudgetBaseUnits,
    field: 'dailyBudgetBaseUnits',
  });
}
