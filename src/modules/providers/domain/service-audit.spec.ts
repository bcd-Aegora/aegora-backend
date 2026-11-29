import { diffServiceDetails } from './service-audit';

describe('diffServiceDetails', () => {
  const existing = { name: 'Feed', category: 'data' as string | null };

  it('returns null when nothing is given', () => {
    expect(diffServiceDetails(existing, {})).toBeNull();
  });

  it('returns null when the values equal the stored ones', () => {
    expect(
      diffServiceDetails(existing, { name: 'Feed', category: 'data' }),
    ).toBeNull();
  });

  it('reports only the changed name', () => {
    expect(
      diffServiceDetails(existing, { name: 'Research feed', category: 'data' }),
    ).toEqual({ name: { from: 'Feed', to: 'Research feed' } });
  });

  it('reports a cleared category', () => {
    expect(diffServiceDetails(existing, { category: null })).toEqual({
      category: { from: 'data', to: null },
    });
  });

  it('reports both fields when both change', () => {
    expect(
      diffServiceDetails(existing, { name: 'X', category: 'research' }),
    ).toEqual({
      name: { from: 'Feed', to: 'X' },
      category: { from: 'data', to: 'research' },
    });
  });

  it('treats an unset category (undefined) as unchanged', () => {
    expect(diffServiceDetails({ name: 'Feed', category: null }, {})).toBeNull();
  });
});
