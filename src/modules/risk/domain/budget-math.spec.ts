import {
  parseBaseUnits,
  sumBaseUnitStrings,
  wouldExceedBudget,
} from './budget-math';

describe('budget-math', () => {
  it('sums and compares integer base units', () => {
    expect(sumBaseUnitStrings(['100', '250'])).toBe('350');
    expect(
      wouldExceedBudget({
        spentAndReservedBaseUnits: '900',
        amountBaseUnits: '200',
        budgetBaseUnits: '1000',
      }),
    ).toBe(true);
    expect(
      wouldExceedBudget({
        spentAndReservedBaseUnits: '800',
        amountBaseUnits: '200',
        budgetBaseUnits: '1000',
      }),
    ).toBe(false);
  });

  it('rejects non-integer amounts', () => {
    expect(() => parseBaseUnits('1.5', 'x')).toThrow(/Invalid x/);
  });
});
